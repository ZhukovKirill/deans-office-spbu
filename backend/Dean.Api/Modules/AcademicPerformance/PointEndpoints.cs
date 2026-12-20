using Dean.Api.Infrastructure;
using Dean.Api.Kernel.Auditing;
using Dean.Api.Kernel.Http;
using Dean.Api.Kernel.Security;
using Dean.Api.Modules.Identity;
using Dean.Api.Modules.Schedule;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Dean.Api.Modules.AcademicPerformance;

public static class PointEndpoints
{
    public static void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("/api/academic-performance/staff/courses/{courseId:guid}/points-plan", ReadPlan).RequireAuthorization().Produces<CoursePointPlanDto>().Produces(404);
        api.MapGet("/api/academic-performance/staff/students/{studentId}/courses/{courseId:guid}/points", ReadScores).RequireAuthorization(Permissions.GradesWrite).Produces<StudentPointScoreDto[]>().Produces(404);
        api.MapPut("/api/academic-performance/staff/courses/{courseId:guid}/points-plan", SavePlan).RequireAuthorization(Permissions.GradesWrite).Produces<CoursePointPlanDto>().Produces(409);
        api.MapPut("/api/academic-performance/staff/students/{studentId}/courses/{courseId:guid}/points/{componentId:guid}", SaveScore).RequireAuthorization(Permissions.GradesWrite).Produces(204).Produces(409);
        api.MapGet("/api/academic-performance/student/courses/{courseId:guid}/points", StudentPoints).RequireAuthorization().Produces<StudentPointsDto>().Produces(404);
    }

    private static async Task<IResult> ReadPlan(Guid courseId, ICurrentActor current, AccessGuard guard, AppDbContext db, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await db.Set<AcademicCourse>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == courseId && x.UniversityId == actor.UniversityId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!actor.Roles.Contains("Teacher") || !await JournalEndpoints.Assigned(db, actor.UniversityId, actor.UserId, courseId, ct)) return Results.Forbid();
        var permission = actor.Can(Permissions.JournalWrite, actor.UniversityId, course.GroupId) ? Permissions.JournalWrite : Permissions.GradesWrite;
        await guard.Require(permission, actor.UniversityId, course.GroupId, ct);
        var plan = await db.Set<CoursePointPlan>().AsNoTracking().Include(x => x.Components).SingleOrDefaultAsync(x => x.CourseId == courseId && x.UniversityId == actor.UniversityId, ct);
        return Results.Ok(plan is null ? new CoursePointPlanDto(courseId, 0, []) : ToDto(plan));
    }

    private static async Task<IResult> ReadScores(string studentId, Guid courseId, ICurrentActor current, AccessGuard guard, IStudentDirectory directory, AppDbContext db, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await db.Set<AcademicCourse>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == courseId && x.UniversityId == actor.UniversityId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        await guard.Require(Permissions.GradesWrite, actor.UniversityId, course.GroupId, ct);
        if (!actor.Roles.Contains("Teacher") || !await JournalEndpoints.Assigned(db, actor.UniversityId, actor.UserId, courseId, ct)) return Results.Forbid();
        var student = await directory.Student(actor.UniversityId, studentId, ct);
        if (student is null || student.GroupId != course.GroupId) return KernelHttp.Problem(ctx, 404, "student_not_found");
        var scores = await db.Set<StudentPointScore>().AsNoTracking().Where(x => x.StudentId == studentId && x.CourseId == courseId && x.UniversityId == actor.UniversityId).ToArrayAsync(ct);
        return Results.Ok(scores.Select(x => new StudentPointScoreDto(x.ComponentId, x.Points, x.Version)).ToArray());
    }

    private static async Task<IResult> SavePlan(Guid courseId, SavePointPlanRequest input, ICurrentActor current, AccessGuard guard, AppDbContext db, AuditWriter audit, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var course = await LockCourse(db, actor.UniversityId, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        await guard.Require(Permissions.GradesWrite, actor.UniversityId, course.GroupId, ct);
        if (!actor.Roles.Contains("Teacher") || !await JournalEndpoints.Assigned(db, actor.UniversityId, actor.UserId, course.Id, ct)) return Results.Forbid();
        ValidatePlan(input.Components);
        var plan = await db.Set<CoursePointPlan>().Include(x => x.Components).SingleOrDefaultAsync(x => x.CourseId == courseId && x.UniversityId == actor.UniversityId, ct);
        if ((plan?.Version ?? 0) != input.Version) return KernelHttp.Problem(ctx, 409, "points_plan_conflict");
        if (input.Components.Any(x => x.Id.HasValue && (plan is null || !plan.Components.Any(c => c.Id == x.Id))))
            return KernelHttp.Problem(ctx, 400, "component_not_found");
        if (plan is not null)
        {
            var scored = await db.Set<StudentPointScore>().Where(x => x.CourseId == courseId && x.UniversityId == actor.UniversityId && x.Points != null)
                .GroupBy(x => x.ComponentId).Select(x => new { ComponentId = x.Key, Maximum = x.Max(s => s.Points) }).ToArrayAsync(ct);
            if (scored.Any(score => !input.Components.Any(x => x.Id == score.ComponentId && x.Maximum >= score.Maximum && x.Kind == plan.Components.Single(c => c.Id == score.ComponentId).Kind)))
                return KernelHttp.Problem(ctx, 409, "points_plan_locked");
            var retained = input.Components.Where(x => x.Id.HasValue).Select(x => x.Id!.Value).ToHashSet();
            foreach (var removed in plan.Components.Where(x => !retained.Contains(x.Id)).ToArray())
            {
                plan.Components.Remove(removed);
                db.Remove(removed);
            }
        }
        if (plan is null) { plan = new() { CourseId = courseId, UniversityId = actor.UniversityId }; db.Add(plan); }
        foreach (var item in input.Components)
        {
            var component = item.Id is { } id ? plan.Components.SingleOrDefault(x => x.Id == id) : null;
            if (component is null)
            {
                component = new() { Id = Guid.NewGuid(), CourseId = courseId, UniversityId = actor.UniversityId };
                plan.Components.Add(component);
                db.Add(component);
            }
            component.Name = item.Name.Trim(); component.Kind = item.Kind; component.Maximum = item.Maximum; component.IsAttendance = item.IsAttendance;
            component.Date = item.Kind == "assessment" ? item.Date : null;
        }
        plan.Version++;
        await audit.Record("academic_performance.points_plan_saved", courseId.ToString(), ct);
        try { await db.SaveChangesAsync(ct); await transaction.CommitAsync(ct); }
        catch (DbUpdateConcurrencyException) { return KernelHttp.Problem(ctx, 409, "points_plan_conflict"); }
        return Results.Ok(ToDto(plan));
    }

    private static async Task<IResult> SaveScore(string studentId, Guid courseId, Guid componentId, SavePointScoreRequest input, ICurrentActor current, AccessGuard guard, IStudentDirectory directory, AppDbContext db, AuditWriter audit, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var course = await LockCourse(db, actor.UniversityId, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        await guard.Require(Permissions.GradesWrite, actor.UniversityId, course.GroupId, ct);
        if (!actor.Roles.Contains("Teacher") || !await JournalEndpoints.Assigned(db, actor.UniversityId, actor.UserId, course.Id, ct)) return Results.Forbid();
        var result = await SaveScores(course, [new(studentId, componentId, input.Points, input.Version)], input.PlanVersion, directory, db, audit, ctx, ct);
        if (result is IStatusCodeHttpResult { StatusCode: 204 }) await transaction.CommitAsync(ct);
        return result;
    }

    private static Task<AcademicCourse?> LockCourse(AppDbContext db, Guid universityId, Guid courseId, CancellationToken ct) =>
        db.Set<AcademicCourse>().FromSqlInterpolated($"SELECT * FROM \"AcademicCourse\" WHERE \"UniversityId\" = {universityId} AND \"Id\" = {courseId} FOR UPDATE")
            .AsNoTracking().SingleOrDefaultAsync(ct);

    internal static async Task<IResult> SaveJournalScores(AcademicCourse course, JournalPointInput[] input, long? planVersion, IStudentDirectory directory, AppDbContext db, AuditWriter audit, HttpContext ctx, CancellationToken ct)
    {
        if (planVersion is null) return KernelHttp.Problem(ctx, 400, "points_plan_version_required");
        var locked = await LockCourse(db, course.UniversityId, course.Id, ct);
        if (locked is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        return await SaveScores(locked, input, planVersion, directory, db, audit, ctx, ct);
    }

    private static async Task<IResult> SaveScores(AcademicCourse course, JournalPointInput[] input, long? planVersion, IStudentDirectory directory, AppDbContext db, AuditWriter audit, HttpContext ctx, CancellationToken ct)
    {
        if (input.Length > 15000 || input.Select(x => (x.StudentId, x.ComponentId)).Distinct().Count() != input.Length)
            return KernelHttp.Problem(ctx, 400, "invalid_point_scores");
        var plan = await db.Set<CoursePointPlan>().AsNoTracking().Include(x => x.Components).SingleOrDefaultAsync(x => x.CourseId == course.Id && x.UniversityId == course.UniversityId, ct);
        if (plan is null || (planVersion.HasValue && planVersion != plan.Version)) return KernelHttp.Problem(ctx, 409, "points_plan_conflict");
        var students = (await directory.Students(course.UniversityId, course.GroupId, ct)).Select(x => x.Id).ToHashSet();
        var components = plan.Components.Where(x => x.Kind is "assessment" or "final").ToDictionary(x => x.Id);
        var existing = await db.Set<StudentPointScore>().Where(x => x.CourseId == course.Id && x.UniversityId == course.UniversityId).ToDictionaryAsync(x => new ValueTuple<string, Guid>(x.StudentId, x.ComponentId), ct);
        foreach (var row in input)
        {
            if (!students.Contains(row.StudentId)) return KernelHttp.Problem(ctx, 404, "student_not_found");
            if (!components.TryGetValue(row.ComponentId, out var component)) return KernelHttp.Problem(ctx, 404, "component_not_found");
            if (row.Points is { } points && (points < 0 || points > component.Maximum || decimal.Round(points, 2) != points)) return KernelHttp.Problem(ctx, 400, "points_out_of_range");
            existing.TryGetValue((row.StudentId, row.ComponentId), out var score);
            if (row.Version != (score?.Version ?? 0)) return KernelHttp.Problem(ctx, 409, "points_conflict");
            if (score?.Points == row.Points) continue;
            if (score is null)
            {
                score = new() { Id = Guid.NewGuid(), UniversityId = course.UniversityId, GroupId = course.GroupId, CourseId = course.Id, ComponentId = row.ComponentId, StudentId = row.StudentId };
                db.Add(score);
            }
            score.Points = row.Points; score.Version++; score.UpdatedAt = DateTimeOffset.UtcNow;
            await audit.Record("academic_performance.points_saved", score.Id.ToString(), ct);
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return KernelHttp.Problem(ctx, 409, "points_conflict"); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation }) { return KernelHttp.Problem(ctx, 409, "points_conflict"); }
        return Results.NoContent();
    }

    private static async Task<IResult> StudentPoints(Guid courseId, ICurrentActor current, IStudentDirectory directory, AppDbContext db, IScheduleJournalLessons schedule, TimeProvider clock, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        if (actor.StudentId is null || !actor.Roles.Contains("Student")) return Results.Forbid();
        var student = await directory.Student(actor.UniversityId, actor.StudentId, ct);
        if (student is null) return Results.Forbid();
        var course = await db.Set<AcademicCourse>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == courseId && x.UniversityId == actor.UniversityId && x.GroupId == student.GroupId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        var plan = await db.Set<CoursePointPlan>().AsNoTracking().Include(x => x.Components).SingleOrDefaultAsync(x => x.CourseId == courseId && x.UniversityId == actor.UniversityId, ct);
        if (plan is null) return Results.Ok(new StudentPointsDto(courseId, 0, [], 0, 0, false));
        var ids = plan.Components.Select(x => x.Id).ToArray();
        var scores = await db.Set<StudentPointScore>().AsNoTracking().Where(x => x.UniversityId == actor.UniversityId && x.StudentId == student.Id && ids.Contains(x.ComponentId)).ToDictionaryAsync(x => x.ComponentId, ct);
        var components = new List<StudentPointComponentDto>();
        var missingAttendance = false;
        var lessons = (await schedule.List(actor.UniversityId, courseId, ct))
            .Where(x => x.GroupId == course.GroupId && x.SemesterId == course.SemesterId && !x.IsCancelled).ToArray();
        var past = lessons.Where(x => x.StartsAt <= clock.GetUtcNow()).Select(x => x.LessonId).ToArray();
        var entries = await db.Set<LessonJournal>().AsNoTracking()
            .Where(x => x.UniversityId == actor.UniversityId && x.CourseId == courseId && past.Contains(x.Id))
            .SelectMany(x => x.Entries.Where(e => e.StudentId == student.Id)).ToArrayAsync(ct);
        foreach (var component in plan.Components)
        {
            decimal? points = null; var incomplete = false;
            if (component.IsAttendance || component.Kind == "activity")
            {
                var marked = entries.Count(x => x.Attendance != AttendanceMark.Unmarked);
                var positive = component.IsAttendance ? entries.Count(x => x.Attendance == AttendanceMark.Present) : entries.Sum(x => (long)x.PlusCount);
                incomplete = component.IsAttendance && marked < past.Length;
                if (component.IsAttendance) missingAttendance |= incomplete;
                if (lessons.Length > 0 && (!component.IsAttendance || marked > 0)) points = Math.Round(Math.Min(component.Maximum, component.Maximum * positive / lessons.Length), 2);
            }
            else if (scores.TryGetValue(component.Id, out var score)) points = score.Points;
            components.Add(new(component.Id, component.Name, component.Kind, component.Maximum, points, incomplete, component.Date));
        }
        var earned = components.Sum(x => x.Points ?? 0);
        return Results.Ok(new StudentPointsDto(courseId, plan.Version, components.ToArray(), earned, components.Sum(x => x.Maximum), missingAttendance));
    }

    private static void ValidatePlan(PointComponentInput[] components)
    {
        if (components is null || components.Length is < 1 or > 30 || components.Where(x => x.Id.HasValue).Select(x => x.Id).Distinct().Count() != components.Count(x => x.Id.HasValue) || components.Sum(x => x.Maximum) != 100m || components.Count(x => x.IsAttendance) > 1 || components.Count(x => x.Kind == "activity") > 1 ||
            components.Any(x => string.IsNullOrWhiteSpace(x.Name) || x.Name.Length > 160 || x.Maximum <= 0 || decimal.Round(x.Maximum, 2) != x.Maximum || !new[] { "assessment", "attendance", "activity", "final" }.Contains(x.Kind) || (x.IsAttendance != (x.Kind == "attendance"))))
            throw new InputValidationException(new Dictionary<string, string[]> { ["components"] = ["План должен содержать компоненты с суммой ровно 100 баллов и корректным видом работ."] });
    }
    private static CoursePointPlanDto ToDto(CoursePointPlan plan) => new(plan.CourseId, plan.Version, plan.Components.Select(x => new PointComponentDto(x.Id, x.Name, x.Kind, x.Maximum, x.IsAttendance, x.Date)).ToArray());
}

public sealed record StudentPointComponentDto(Guid Id, string Name, string Kind, decimal Maximum, decimal? Points, bool Incomplete, DateOnly? Date = null);
public sealed record StudentPointsDto(Guid CourseId, long PlanVersion, StudentPointComponentDto[] Components, decimal Earned, decimal Maximum, bool AttendanceIncomplete);
