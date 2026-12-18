using Dean.Api.Infrastructure;
using Dean.Api.Kernel.Security;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
namespace Dean.Api.Modules.Identity;

public static class StaffDemoSeed
{
    public const string UpgradeVersion = "workplace-roles-v1";

    public static async Task UpgradeKnownAccounts(AppDbContext db, UserManager<ApplicationUser> users, Guid universityId)
    {
        if (await db.Set<DemoUpgrade>().AnyAsync(x => x.UniversityId == universityId && x.Version == UpgradeVersion)) return;
        await using var transaction = await db.Database.BeginTransactionAsync();
        var groups = await db.StudyGroups.Where(x => x.UniversityId == universityId).OrderBy(x => x.Id).Select(x => x.Id).ToArrayAsync();
        var teacherEmails = new[] { "staff@demo.invalid", "teacher2@demo.invalid", "teacher3@demo.invalid" };
        foreach (var email in teacherEmails)
        {
            var user = await RequireKnownAccount(users, email, universityId);
            Check(await users.AddToRolesAsync(user, (new[] { "Staff", "Teacher" }).Except(await users.GetRolesAsync(user))));
            // Retire the original universal staff fixture's unrelated administrative duties once.
            db.StaffGrants.RemoveRange(await db.StaffGrants.Where(x => x.UserId == user.Id && x.UniversityId == universityId &&
                (x.Permission == Permissions.RequestsManage || x.Permission == Permissions.AnnouncementsPublish || x.Permission == Permissions.SourcesManage)).ToListAsync());
            foreach (var group in groups)
                await AddMissingGrants(db, user.Id, universityId, group,
                    [Permissions.GradesRead, Permissions.JournalWrite, Permissions.GradesWrite, Permissions.ScheduleWrite]);
        }
        db.Add(new DemoUpgrade { UniversityId = universityId, Version = UpgradeVersion, AppliedAt = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
    }

    private static async Task<ApplicationUser> RequireKnownAccount(UserManager<ApplicationUser> users, string email, Guid universityId)
    {
        var user = await DemoAccountLookup.Find(users, email);
        if (user is null || user.UniversityId != universityId)
            throw new InvalidOperationException("Known demo account missing or university mismatch.");
        return user;
    }

    private static async Task AddMissingGrants(AppDbContext db, string userId, Guid universityId, Guid groupId, string[] permissions)
    {
        foreach (var permission in permissions)
            if (!await db.StaffGrants.AnyAsync(x => x.UserId == userId && x.UniversityId == universityId && x.GroupId == groupId && x.Permission == permission))
                db.StaffGrants.Add(new() { Id = Guid.NewGuid(), UserId = userId, UniversityId = universityId, GroupId = groupId, Permission = permission });
    }

    private static void Check(IdentityResult result)
    {
        if (!result.Succeeded) throw new InvalidOperationException("Could not create staff demo account.");
    }
}
