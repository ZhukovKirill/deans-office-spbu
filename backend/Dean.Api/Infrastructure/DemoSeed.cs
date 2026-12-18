using Dean.Api.Modules.Identity;
using Dean.Api.Kernel.Security;
using Dean.Api.Modules.Schedule;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
namespace Dean.Api.Infrastructure;

public static class DemoSeed
{
    public static async Task Run(IServiceProvider services, IConfiguration config)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.Database.MigrateAsync();
        if (!config.GetValue<bool>("Demo:Enabled"))
            return;
        var passwords = new[] { config["Demo:Password1"], config["Demo:Password2"], config["Demo:StaffPassword"] };
        if (passwords.Any(x => string.IsNullOrWhiteSpace(x) || x.StartsWith("CHANGE_ME", StringComparison.Ordinal)) || passwords.Distinct().Count() != 3)
            throw new InvalidOperationException("Set three different strong Demo passwords, including StaffPassword.");
        var universityId = Guid.Parse("10000000-0000-0000-0000-000000000001");
        var groupId = Guid.Parse("20000000-0000-0000-0000-000000000001");
        if (!await db.Universities.AnyAsync(x => x.Id == universityId))
        {
            db.Universities.Add(new()
            {
                Id = universityId,
                Name = "Санкт-Петербургский государственный университет"
            });
            await db.SaveChangesAsync();
        }
        if (!await db.StudyGroups.AnyAsync(x => x.Id == groupId))
        {
            db.StudyGroups.Add(new()
            {
                Id = groupId,
                UniversityId = universityId,
                Name = "ЦД-101"
            });
            await db.SaveChangesAsync();
        }
        if (!await db.StudyGroups.AnyAsync(g => g.Id == ScheduleDemo.SecondGroup))
            db.StudyGroups.Add(new() { Id = ScheduleDemo.SecondGroup, UniversityId = universityId, Name = "ПИ-22" });
        await db.SaveChangesAsync();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var roles = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
        foreach (var role in new[] { "Student", "Staff", "Teacher" })
        if (!await roles.RoleExistsAsync(role))
            Check(await roles.CreateAsync(new(role)));
        string? teacherId = null;
        for (var i = 0; i < 3; i++)
        {
            var email = i < 2 ? $"student{i + 1}@demo.invalid" : "staff@demo.invalid";
            var user = await DemoAccountLookup.Find(users, email);
            var created = user is null;
            if (user is null)
            {
                user = new()
                {
                    UserName = email,
                    Email = email,
                    UniversityId = universityId,
                    DisplayName = i switch
                    {
                        0 => "Алексей Примеров",
                        1 => "Мария Образцова",
                        _ => "Иван Викторович Лебедев"
                    }
                };
                Check(await users.CreateAsync(user, passwords[i]!));
            }
            if (user.UniversityId != universityId)
                throw new InvalidOperationException("Demo account university mismatch.");
            if (i == 2)
            {
                teacherId = user.Id;
                if (created && !await users.IsInRoleAsync(user, "Teacher")) Check(await users.AddToRoleAsync(user, "Teacher"));
                if (created && !await db.StaffGrants.AnyAsync(g => g.UserId == user.Id && g.UniversityId == universityId && g.Permission == Permissions.ScheduleWrite && g.GroupId == ScheduleDemo.SecondGroup))
                    db.StaffGrants.Add(new() { Id = Guid.NewGuid(), UserId = user.Id, UniversityId = universityId, Permission = Permissions.ScheduleWrite, GroupId = ScheduleDemo.SecondGroup });
            }
            var role = i < 2 ? "Student" : "Staff";
            if (created && !await users.IsInRoleAsync(user, role))
                Check(await users.AddToRoleAsync(user, role));
            if (i < 2)
            {
                var targetGroup = groupId;
                var profile = await db.StudentProfiles.SingleOrDefaultAsync(x => x.UserId == user.Id && x.UniversityId == universityId);
                if (profile is null) db.StudentProfiles.Add(new()
                {
                    UserId = user.Id,
                    UniversityId = universityId,
                    StudyGroupId = targetGroup
                });
            }
            if (i == 2 && created)
                foreach (var permission in new[] { Permissions.ScheduleWrite, Permissions.GradesRead, Permissions.JournalWrite, Permissions.GradesWrite })
                {
                    Guid? target = Permissions.IsUniversityWide(permission) ? null : groupId;
                    if (!await db.StaffGrants.AnyAsync(x => x.UserId == user.Id && x.UniversityId == universityId && x.Permission == permission && x.GroupId == target))
                        db.StaffGrants.Add(new()
                        {
                            Id = Guid.NewGuid(),
                            UserId = user.Id,
                            UniversityId = universityId,
                            Permission = permission,
                            GroupId = target
                        });
                }
            await db.SaveChangesAsync();
        }
        await Dean.Api.Modules.AcademicPerformance.AcademicDemoSeed.Run(db, universityId, groupId);
        // Fresh workplace fixtures use a coherent two-week calendar. Existing legacy entries are preserved.
        await scope.ServiceProvider.GetRequiredService<WorkplaceDemo>().Initialize();
        await StaffDemoSeed.UpgradeKnownAccounts(db, users, universityId);
        await scope.ServiceProvider.GetRequiredService<Dean.Api.Modules.AcademicPerformance.WorkplaceAcademicDemoSeed>().Initialize();
        if (scope.ServiceProvider.GetRequiredService<IHostEnvironment>().IsDevelopment()
            && config["Demo:LocalStudentPassword"] is { Length: > 0 } studentPassword
            && config["Demo:LocalTeacherPassword"] is { Length: > 0 } teacherPassword)
            await SetLocalCredentials(db, users, universityId, studentPassword, teacherPassword,
                config.GetValue<bool>("Demo:UseLocalLogins"));
    }

    // Only the local initializer receives these values. Keep Identity's normal password policy intact.
    private static async Task SetLocalCredentials(AppDbContext db, UserManager<ApplicationUser> users,
        Guid universityId, string studentPassword, string teacherPassword, bool useLocalLogins)
    {
        string[] teachers = ["staff@demo.invalid", "teacher2@demo.invalid", "teacher3@demo.invalid"];
        var students = new List<string> { "student1@demo.invalid", "student2@demo.invalid" };
        for (var group = 1; group <= 3; group++)
            for (var index = 1; index <= 10; index++)
                students.Add($"group{group}.student{index}@demo.invalid");

        var emails = students.Concat(teachers).ToArray();
        var accounts = await db.Users.Where(u => u.UniversityId == universityId &&
            (emails.Contains(u.Email!) || u.UserName == "student" || u.UserName == "teacher")).ToListAsync();
        foreach (var account in accounts)
        {
            // Preserve the profile email and all existing links to the account's ID.
            var login = account.Email switch
            {
                "student1@demo.invalid" => "student",
                "staff@demo.invalid" => "teacher",
                _ => account.UserName is "student" or "teacher" ? account.UserName : null
            };
            if (useLocalLogins && login is not null && account.UserName != login)
                Check(await users.SetUserNameAsync(account, login));
            if (useLocalLogins && login is not null)
            {
                var email = login + "@spbu.ru";
                if (account.Email != email) Check(await users.SetEmailAsync(account, email));
            }
            var password = account.UserName == "teacher" || teachers.Contains(account.Email) ? teacherPassword : studentPassword;
            if (await users.CheckPasswordAsync(account, password)) continue;
            account.PasswordHash = users.PasswordHasher.HashPassword(account, password);
            Check(await users.UpdateSecurityStampAsync(account));
        }
    }
    private static void Check(IdentityResult result)
    {
        if (!result.Succeeded)
            throw new InvalidOperationException(string.Join("; ", result.Errors.Select(x => x.Description)));
    }
}
