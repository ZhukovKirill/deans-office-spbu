using Dean.Api.Infrastructure;
using Dean.Api.Kernel.Auditing;
using Dean.Api.Kernel.Http;
using Dean.Api.Kernel.Security;
using Dean.Api.Modules.Identity;
using Dean.Api.Modules.Schedule;
using Microsoft.EntityFrameworkCore;

namespace Dean.Api.Modules.AcademicPerformance;

public static class PointEndpoints
{
    public static void Map(IEndpointRouteBuilder api)
    {
        var staff = api.MapGroup("/api/academic-performance/staff").RequireAuthorization(Permissions.GradesWrite);
        staff.MapGet("/courses/{courseId:guid}/points-plan", ReadPlan).Produces<CoursePointPlanDto>().Produces(404);
        staff.MapPut("/courses/{courseId:guid}/points-plan", SavePlan).Produces<CoursePointPlanDto>().Produces(409);
        staff.MapGet("/students/{studentId}/courses/{courseId:guid}/points", ReadScores).Produces<StudentPointScoreDto[]>().Produces(404);
        staff.MapGet("/students/{studentId}/courses/{courseId:guid}/points-progress", ReadProgress).Produces<StaffPointProgressDto>().Produces(404);
        staff.MapPut("/students/{studentId}/courses/{courseId:guid}/points/{componentId:guid}", SaveScore).Produces(204).Produces(409);
        staff.MapPut("/students/{studentId}/courses/{courseId:guid}/final-attendance", SaveAttendance).Produces(204).Produces(409);
        api.MapGet("/api/academic-performance/student/courses/{courseId:guid}/points", StudentPoints).RequireAuthorization().Produces<StudentPointsDto>().Produces(404);
    }

    private static async Task<IResult> ReadPlan(Guid courseId, ICurrentActor current, AccessGuard guard, AppDbContext db, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        var plan = await FindPlan(db, course, ct);
        return Results.Ok(ToDto(course, plan, await ScoresExist(db, course, ct)));
    }

    private static async Task<IResult> ReadScores(string studentId, Guid courseId, ICurrentActor current, AccessGuard guard,
        IStudentDirectory directory, AppDbContext db, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        if (!await InGroup(directory, course, studentId, ct)) return KernelHttp.Problem(ctx, 404, "student_not_found");
        return Results.Ok(ScoreDtos(await Scores(db, course, studentId, ct)));
    }

    private static async Task<IResult> ReadProgress(string studentId, Guid courseId, ICurrentActor current, AccessGuard guard,
        IStudentDirectory directory, AppDbContext db, IScheduleJournalLessons schedule, TimeProvider clock, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        if (!await InGroup(directory, course, studentId, ct)) return KernelHttp.Problem(ctx, 404, "student_not_found");

        var plan = await FindPlan(db, course, ct);
        var scores = await Scores(db, course, studentId, ct);
        var attendance = await FinalAttendance(db, course, studentId, ct);
        var progress = await PointProgress.Read(course, studentId, plan, scores, attendance?.Present, db, schedule, clock, ct);
        return Results.Ok(new StaffPointProgressDto(progress, ScoreDtos(scores), attendance?.Version ?? 0));
    }

    private static async Task<IResult> SavePlan(Guid courseId, SavePointPlanRequest input, ICurrentActor current, AccessGuard guard,
        AppDbContext db, AuditWriter audit, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        ValidatePlan(input.Components);

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockCourse(db, course, ct);
        var plan = await FindPlan(db, course, ct);
        if ((plan?.Version ?? 0) != input.Version) return KernelHttp.Problem(ctx, 409, "points_plan_conflict");

        var previous = plan?.Components.ToDictionary(x => x.Id) ?? [];
        if (input.Components.Any(x => x.Id is { } id && !previous.ContainsKey(id)))
            return KernelHttp.Problem(ctx, 409, "points_plan_conflict");
        var locked = await ScoresExist(db, course, ct);
        if (locked && (previous.Count != input.Components.Length || input.Components.Any(x =>
            x.Id is not { } id || previous[id].Maximum != x.Maximum || previous[id].Kind != x.Kind)))
            return KernelHttp.Problem(ctx, 409, "points_plan_locked");

        if (plan is null)
        {
            plan = new() { CourseId = course.Id, UniversityId = course.UniversityId };
            db.Add(plan);
        }
        var retained = input.Components.Select(x => x.Id).ToHashSet();
        foreach (var removed in plan.Components.Where(x => !retained.Contains(x.Id)).ToArray())
        {
            plan.Components.Remove(removed);
            db.Remove(removed);
        }
        for (var index = 0; index < input.Components.Length; index++)
        {
            var item = input.Components[index];
            var component = item.Id is { } id ? previous[id] : new CoursePointComponent
                { Id = Guid.NewGuid(), CourseId = course.Id, UniversityId = course.UniversityId };
            if (item.Id is null)
            {
                plan.Components.Add(component);
                db.Add(component);
            }
            component.Name = item.Name.Trim();
            component.Kind = item.Kind;
            component.IsAttendance = item.IsAttendance;
            component.Maximum = item.Maximum;
            component.Position = index;
        }
        plan.RequiresFinalAttendance = input.RequiresFinalAttendance ?? plan.RequiresFinalAttendance;
        plan.Version++;
        await audit.Record("academic_performance.points_plan_saved", courseId.ToString(), ct);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return KernelHttp.Problem(ctx, 409, "points_plan_conflict"); }
        await tx.CommitAsync(ct);
        return Results.Ok(ToDto(course, plan, locked));
    }

    private static async Task<IResult> SaveScore(string studentId, Guid courseId, Guid componentId, SavePointScoreRequest input,
        ICurrentActor current, AccessGuard guard, IStudentDirectory directory, AppDbContext db, AuditWriter audit, HttpContext ctx,
        CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        if (!await InGroup(directory, course, studentId, ct)) return KernelHttp.Problem(ctx, 404, "student_not_found");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockCourse(db, course, ct);
        var plan = await FindPlan(db, course, ct);
        if (input.PlanVersion is { } version && version != plan?.Version)
            return KernelHttp.Problem(ctx, 409, "points_plan_conflict");
        var component = plan?.Components.SingleOrDefault(x => x.Id == componentId && !x.IsAttendance);
        if (component is null) return KernelHttp.Problem(ctx, 404, "component_not_found");
        if (input.Points is { } points && (points < 0 || points > component.Maximum || decimal.Round(points, 2) != points))
            throw new InputValidationException(new Dictionary<string, string[]> { ["points"] = ["Укажите баллы от нуля до максимума работы с точностью до сотых."] });

        var score = await db.Set<StudentPointScore>().SingleOrDefaultAsync(x => x.StudentId == studentId
            && x.ComponentId == componentId && x.CourseId == course.Id && x.UniversityId == course.UniversityId, ct);
        if (input.Version != (score?.Version ?? 0)) return KernelHttp.Problem(ctx, 409, "points_conflict");
        if (score?.Points == input.Points) return Results.NoContent();
        if (score is null)
        {
            score = new() { Id = Guid.NewGuid(), UniversityId = course.UniversityId, GroupId = course.GroupId,
                CourseId = course.Id, ComponentId = componentId, StudentId = studentId };
            db.Add(score);
        }
        score.Points = input.Points;
        score.Version++;
        score.UpdatedAt = DateTimeOffset.UtcNow;
        await audit.Record("academic_performance.points_saved", score.Id.ToString(), ct);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return KernelHttp.Problem(ctx, 409, "points_conflict"); }
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> SaveAttendance(string studentId, Guid courseId, SaveFinalAttendanceRequest input,
        ICurrentActor current, AccessGuard guard, IStudentDirectory directory, AppDbContext db, AuditWriter audit, HttpContext ctx,
        CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null) return KernelHttp.Problem(ctx, 404, "course_not_found");
        if (!await CanTeach(db, guard, course, actor, ct)) return Results.Forbid();
        if (!await InGroup(directory, course, studentId, ct)) return KernelHttp.Problem(ctx, 404, "student_not_found");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await LockCourse(db, course, ct);
        var plan = await FindPlan(db, course, ct);
        if (plan is null || !plan.RequiresFinalAttendance || plan.Version != input.PlanVersion)
            return KernelHttp.Problem(ctx, 409, "points_plan_conflict");
        var attendance = await FinalAttendance(db, course, studentId, ct, tracking: true);
        if ((attendance?.Version ?? 0) != input.Version) return KernelHttp.Problem(ctx, 409, "final_attendance_conflict");
        if (attendance?.Present == input.Present) return Results.NoContent();
        if (attendance is null)
        {
            attendance = new() { CourseId = course.Id, UniversityId = course.UniversityId, GroupId = course.GroupId, StudentId = studentId };
            db.Add(attendance);
        }
        attendance.Present = input.Present;
        attendance.Version++;
        await audit.Record("academic_performance.final_attendance_saved", courseId.ToString(), ct);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return KernelHttp.Problem(ctx, 409, "final_attendance_conflict"); }
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> StudentPoints(Guid courseId, ICurrentActor current, IStudentDirectory directory,
        AppDbContext db, IScheduleJournalLessons schedule, TimeProvider clock, HttpContext ctx, CancellationToken ct)
    {
        var actor = (await current.Get(ct))!;
        if (actor.StudentId is null || !actor.Roles.Contains("Student")) return Results.Forbid();
        var student = await directory.Student(actor.UniversityId, actor.StudentId, ct);
        if (student is null) return Results.Forbid();
        var course = await FindCourse(db, actor, courseId, ct);
        if (course is null || course.GroupId != student.GroupId) return KernelHttp.Problem(ctx, 404, "course_not_found");

        var plan = await FindPlan(db, course, ct);
        var scores = await Scores(db, course, student.Id, ct);
        var attendance = plan?.RequiresFinalAttendance == true ? await FinalAttendance(db, course, student.Id, ct) : null;
        return Results.Ok(await PointProgress.Read(course, student.Id, plan, scores, attendance?.Present, db, schedule, clock, ct));
    }

    private static Task<AcademicCourse?> FindCourse(AppDbContext db, Actor actor, Guid courseId, CancellationToken ct) =>
        db.Set<AcademicCourse>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == courseId && x.UniversityId == actor.UniversityId, ct);

    private static async Task<bool> CanTeach(AppDbContext db, AccessGuard guard, AcademicCourse course, Actor actor, CancellationToken ct)
    {
        await guard.Require(Permissions.GradesWrite, course.UniversityId, course.GroupId, ct);
        return actor.Roles.Contains("Teacher") && await JournalEndpoints.Assigned(db, course.UniversityId, actor.UserId, course.Id, ct);
    }

    private static async Task<bool> InGroup(IStudentDirectory directory, AcademicCourse course, string studentId, CancellationToken ct) =>
        (await directory.Student(course.UniversityId, studentId, ct))?.GroupId == course.GroupId;

    // Both first scores and plan edits take the same lock, so a score can't be written against changing weights.
    internal static Task<AcademicCourse[]> LockCourse(AppDbContext db, AcademicCourse course, CancellationToken ct) =>
        db.Set<AcademicCourse>().FromSqlInterpolated(
            $"SELECT * FROM \"AcademicCourse\" WHERE \"Id\" = {course.Id} AND \"UniversityId\" = {course.UniversityId} FOR UPDATE")
            .AsNoTracking().ToArrayAsync(ct);

    private static Task<CoursePointPlan?> FindPlan(AppDbContext db, AcademicCourse course, CancellationToken ct) =>
        db.Set<CoursePointPlan>().Include(x => x.Components)
            .SingleOrDefaultAsync(x => x.CourseId == course.Id && x.UniversityId == course.UniversityId, ct);

    private static Task<bool> ScoresExist(AppDbContext db, AcademicCourse course, CancellationToken ct) =>
        db.Set<StudentPointScore>().AnyAsync(x => x.CourseId == course.Id && x.UniversityId == course.UniversityId, ct);

    private static Task<StudentPointScore[]> Scores(AppDbContext db, AcademicCourse course, string studentId, CancellationToken ct) =>
        db.Set<StudentPointScore>().AsNoTracking().Where(x => x.StudentId == studentId && x.CourseId == course.Id
            && x.GroupId == course.GroupId && x.UniversityId == course.UniversityId).ToArrayAsync(ct);

    private static Task<CourseFinalAttendance?> FinalAttendance(AppDbContext db, AcademicCourse course, string studentId,
        CancellationToken ct, bool tracking = false)
    {
        var marks = db.Set<CourseFinalAttendance>().AsQueryable();
        if (!tracking) marks = marks.AsNoTracking();
        return marks.SingleOrDefaultAsync(x => x.CourseId == course.Id && x.UniversityId == course.UniversityId
            && x.GroupId == course.GroupId && x.StudentId == studentId, ct);
    }

    private static StudentPointScoreDto[] ScoreDtos(StudentPointScore[] scores) =>
        scores.Select(x => new StudentPointScoreDto(x.ComponentId, x.Points, x.Version)).ToArray();

    private static void ValidatePlan(PointComponentInput[] components)
    {
        if (components is null || components.Length is < 1 or > 30 || components.Any(x => x is null
            || string.IsNullOrWhiteSpace(x.Name) || x.Name.Trim().Length > 160 || x.Maximum is <= 0 or > 100
            || decimal.Round(x.Maximum, 2) != x.Maximum || x.Kind is not ("assessment" or "attendance" or "final")
            || x.IsAttendance != (x.Kind == "attendance")) || components.Sum(x => x.Maximum) != 100
            || components.Count(x => x.IsAttendance) > 1
            || components.Where(x => x.Id.HasValue).Select(x => x.Id).Distinct().Count() != components.Count(x => x.Id.HasValue))
            throw new InputValidationException(new Dictionary<string, string[]> {
                ["components"] = ["Укажите от 1 до 30 работ общей стоимостью 100 баллов. Посещение занятий можно добавить один раз."]
            });
    }

    private static CoursePointPlanDto ToDto(AcademicCourse course, CoursePointPlan? plan, bool locked) =>
        new(course.Id, plan?.Version ?? 0, plan is null ? [] : PointProgress.Ordered(plan)
            .Select(x => new PointComponentDto(x.Id, x.Name, x.Kind, x.Maximum, x.IsAttendance)).ToArray(),
            plan?.RequiresFinalAttendance ?? false, locked, course.Assessment, PointScale.Bands);
}
