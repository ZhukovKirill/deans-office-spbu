using System.Security.Claims;
using Dean.Api.Kernel.Http;

namespace Dean.Api.Modules.Identity;

internal static class PortalAccess
{
    // An area narrows the allowed sign-in. Only roles from Identity can grant access.
    public static bool Allows(ICollection<string> roles, string? area)
    {
        if (roles.Contains("Dean")) return false;
        var student = roles.Contains("Student");
        var teacher = roles.Contains("Teacher") && roles.Contains("Staff");
        return area switch { "student" => student, "staff" => teacher, null => student || teacher, _ => false };
    }
}

public static class AccountBinding
{
    // A mismatch vetoes stale-tab requests. This header never authenticates or grants rights.
    public static void UseAccountBinding(this WebApplication app) => app.Use(async (ctx, next) =>
    {
        var path = ctx.Request.Path;
        // A cookie issued before a role change must not keep the old cabinet available.
        if (ctx.User.Identity?.IsAuthenticated == true && path.StartsWithSegments("/api"))
        {
            var actor = await ctx.RequestServices.GetRequiredService<Kernel.Security.ICurrentActor>().Get(ctx.RequestAborted);
            if (actor is null || !PortalAccess.Allows(actor.Roles, null))
            {
                await ctx.RequestServices.GetRequiredService<Microsoft.AspNetCore.Identity.SignInManager<ApplicationUser>>().SignOutAsync();
                ctx.User = new ClaimsPrincipal(new ClaimsIdentity());
            }
        }
        if (path.StartsWithSegments("/api") && !path.Equals("/api/identity/login") && !path.Equals("/api/identity/csrf")
            && ctx.Request.Headers.TryGetValue("X-Dean-Account", out var expected) && !string.IsNullOrEmpty(expected))
        {
            var current = ctx.User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (ctx.User.Identity?.IsAuthenticated != true || expected.Count != 1 || expected[0] != current)
            {
                await KernelHttp.Problem(ctx, 401, "account_changed").ExecuteAsync(ctx);
                return;
            }
        }
        await next();
    });
}
