using Microsoft.AspNetCore.Identity;

namespace Dean.Api.Modules.Identity;

public static class DemoAccountLookup
{
    public static async Task<ApplicationUser?> Find(UserManager<ApplicationUser> users, string email)
    {
        var user = await users.FindByEmailAsync(email);
        if (user is not null) return user;
        var login = email switch {
            "student1@demo.invalid" => "student",
            "staff@demo.invalid" => "teacher",
            _ => null
        };
        return login is null ? null : await users.FindByNameAsync(login);
    }
}
