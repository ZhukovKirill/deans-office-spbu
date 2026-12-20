using Dean.Api.Infrastructure;
using Dean.Api.Modules.Schedule;
using Microsoft.EntityFrameworkCore;

namespace Dean.Api.Modules.AcademicPerformance;

public sealed record PointGradeBand(decimal Minimum, string Ects, int Grade, bool CreditPassed);

internal static class PointScale
{
    public static readonly PointGradeBand[] Bands =
    [
        new(90, "A", 5, true),
        new(80, "B", 4, true),
        new(70, "C", 4, true),
        new(61, "D", 3, true),
        new(50, "E", 3, true),
        new(0, "F", 2, false)
    ];

    public static PointGradeBand At(decimal points) => Bands.First(band => points >= band.Minimum);
}

public sealed record StudentPointComponentDto(Guid Id, string Name, string Kind, decimal Maximum, decimal? Points, bool Incomplete);
public sealed record StudentPointsDto(Guid CourseId, long PlanVersion, StudentPointComponentDto[] Components, decimal Earned,
    decimal Maximum, bool AttendanceIncomplete, bool RequiresFinalAttendance, bool? FinalAttendance, PointGradeBand? Standing,
    PointGradeBand[] Scale);
public sealed record StaffPointProgressDto(StudentPointsDto Progress, StudentPointScoreDto[] Scores, long FinalAttendanceVersion);

internal static class PointProgress
{
    public static IOrderedEnumerable<CoursePointComponent> Ordered(CoursePointPlan plan) =>
        plan.Components.OrderBy(x => x.Position).ThenBy(x => x.Kind).ThenBy(x => x.Name).ThenBy(x => x.Id);

    public static async Task<StudentPointsDto> Read(AcademicCourse course, string studentId, CoursePointPlan? plan,
        StudentPointScore[] scores, bool? finalAttendance, AppDbContext db, IScheduleJournalLessons schedule, TimeProvider clock,
        CancellationToken ct)
    {
        if (plan is null) return new(course.Id, 0, [], 0, 0, false, false, null, null, PointScale.Bands);

        var earnedByComponent = scores.ToDictionary(x => x.ComponentId, x => x.Points);
        var components = new List<StudentPointComponentDto>();
        foreach (var component in Ordered(plan))
        {
            var (points, incomplete) = component.IsAttendance
                ? await ClassAttendance(course, studentId, component.Maximum, db, schedule, clock, ct)
                : (earnedByComponent.GetValueOrDefault(component.Id), false);
            components.Add(new(component.Id, component.Name, component.Kind, component.Maximum, points, incomplete));
        }

        var earned = components.Sum(x => x.Points ?? 0);
        return new(course.Id, plan.Version, components.ToArray(), earned, components.Sum(x => x.Maximum),
            components.Any(x => x.Incomplete), plan.RequiresFinalAttendance, plan.RequiresFinalAttendance ? finalAttendance : null,
            components.Any(x => x.Points.HasValue) ? PointScale.At(earned) : null, PointScale.Bands);
    }

    private static async Task<(decimal? Points, bool Incomplete)> ClassAttendance(AcademicCourse course, string studentId,
        decimal maximum, AppDbContext db, IScheduleJournalLessons schedule, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var lessons = await schedule.List(course.UniversityId, course.Id, ct);
        var past = lessons.Where(x => x.GroupId == course.GroupId && x.SemesterId == course.SemesterId
            && !x.IsCancelled && x.StartsAt < now).Select(x => x.LessonId).ToArray();
        if (past.Length == 0) return (null, false);

        var marked = await db.Set<LessonJournal>().AsNoTracking()
            .Where(x => x.UniversityId == course.UniversityId && x.CourseId == course.Id && past.Contains(x.Id))
            .SelectMany(x => x.Entries.Where(entry => entry.StudentId == studentId && entry.Attendance != AttendanceMark.Unmarked))
            .Select(x => x.Attendance).ToArrayAsync(ct);
        if (marked.Length == 0) return (null, true);

        var points = Math.Min(maximum, Math.Round(maximum * marked.Count(x => x == AttendanceMark.Present) / marked.Length, 2));
        return (points, marked.Length < past.Length);
    }
}
