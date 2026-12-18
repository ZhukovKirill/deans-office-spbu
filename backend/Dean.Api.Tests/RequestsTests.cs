using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Dean.Api.Modules.Requests;
using Dean.Api.Kernel.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity;
using System.Net;
using System.Net.Http.Json;
using Dean.Api.Infrastructure;
using Dean.Api.Modules.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

public sealed class RequestsTests
{
    [Fact]
    public async Task StudentsSubmitWithoutStaffWorkflowAndCannotOrderCertificates()
    {
        await using var env = await TestApp.Create();
        using var student = await env.Login("student1@demo.invalid", env.Password1);
        using var other = await env.Login("student2@demo.invalid", env.Password2);
        using var teacher = await env.Login("staff@demo.invalid", env.StaffPassword);
        const string url = "/api/requests/student";
        var body = new CreateRequest(Guid.NewGuid(), new("dormitory", Reason: "Заселение"));
        Assert.Equal(HttpStatusCode.BadRequest, (await student.PostAsJsonAsync(url, body)).StatusCode);
        await Csrf(student);
        await Csrf(teacher);
        Assert.Equal(HttpStatusCode.Forbidden, (await teacher.PostAsJsonAsync(url, body)).StatusCode);
        foreach (var kind in new[] { "certificate", "study_period_certificate", "scholarship_certificate" })
            Assert.Equal(HttpStatusCode.BadRequest, (await student.PostAsJsonAsync(url, new CreateRequest(Guid.NewGuid(), new(kind, "Test", 1)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await student.PostAsJsonAsync(url, new CreateRequest(Guid.NewGuid(), new("statement", Reason: "Нет периода")))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await student.PostAsJsonAsync(url, new CreateRequest(Guid.NewGuid(), new("bank_card", Reason: " ")))).StatusCode);
        var responses = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => student.PostAsJsonAsync(url, body)));
        Assert.Single(responses, x => x.StatusCode == HttpStatusCode.Created);
        Assert.All(responses, x => Assert.True(x.IsSuccessStatusCode));
        var row = Assert.Single((await student.GetFromJsonAsync<RequestDto[]>(url))!);
        Assert.Equal(RequestStatus.Submitted, row.Status);
        Assert.Equal(RequestStatus.Submitted, Assert.Single(row.History).Status);
        Assert.False(string.IsNullOrEmpty(row.Number));
        Assert.Equal(row.Id, (await student.GetFromJsonAsync<RequestDto>(url + "/summary"))!.Id);
        Assert.Equal(HttpStatusCode.Conflict, (await student.PostAsJsonAsync(url, body with { Input = new("dormitory", Reason: "Другое") })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"{url}/{row.Id}")).StatusCode);
        Assert.Empty((await other.GetFromJsonAsync<RequestDto[]>(url))!);
        Assert.Equal(HttpStatusCode.NotFound, (await teacher.PostAsJsonAsync($"/api/requests/staff/{row.Id}/status", new ChangeStatus(RequestStatus.InReview, 1))).StatusCode);
        using var fresh = await env.Login("student1@demo.invalid", env.Password1);
        Assert.Equal(RequestStatus.Submitted, (await fresh.GetFromJsonAsync<RequestDto>($"{url}/{row.Id}"))!.Status);
        foreach (var type in RequestCatalog.Entries.Where(x => x.Form != "certificate"))
        {
            var form = type.Form == "period" ? new RequestInput(type.Kind, Reason: "Тест", Start: new(2026, 12, 1), End: new(2026, 12, 2)) : new RequestInput(type.Kind, Reason: "Тест");
            Assert.Equal(HttpStatusCode.Created, (await student.PostAsJsonAsync(url, new CreateRequest(Guid.NewGuid(), form))).StatusCode);
        }
        Assert.Equal(14, (await student.GetFromJsonAsync<RequestDto[]>(url))!.Length);
    }

    [Fact]
    public async Task LegacyDeanAndMismatchedAreaCannotSignIn()
    {
        await using var env = await TestApp.Create();
        using var client = env.Factory.CreateClient();
        await Csrf(client);
        const string login = "/api/identity/login";
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync(login, new LoginRequest("student1@demo.invalid", env.Password1, "staff"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync(login, new LoginRequest("staff@demo.invalid", env.StaffPassword, "student"))).StatusCode);
        using var legacy = await env.Login("staff@demo.invalid", env.StaffPassword);
        using var scope = env.Factory.Services.CreateScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var roles = scope.ServiceProvider.GetRequiredService<RoleManager<IdentityRole>>();
        var user = (await users.FindByEmailAsync("staff@demo.invalid"))!;
        Assert.True((await roles.CreateAsync(new IdentityRole("Dean"))).Succeeded);
        Assert.True((await users.AddToRoleAsync(user, "Dean")).Succeeded);
        Assert.Equal(HttpStatusCode.Unauthorized, (await legacy.GetAsync("/api/identity/session")).StatusCode);
        Assert.True((await users.RemoveFromRoleAsync(user, "Teacher")).Succeeded);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync(login, new LoginRequest("staff@demo.invalid", env.StaffPassword))).StatusCode);
        Assert.True((await users.RemoveFromRoleAsync(user, "Dean")).Succeeded);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync(login, new LoginRequest("staff@demo.invalid", env.StaffPassword))).StatusCode);
    }

    [Fact]
    public async Task UpgradeFromPreviousSchemaPreservesIdentityAndAcademicData()
    {
        await using var env = await TestApp.Create();
        using var scope = env.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var users = await db.Users.CountAsync();
        var grades = await db.Set<Dean.Api.Modules.AcademicPerformance.AcademicGrade>().CountAsync();
        var migrator = db.Database.GetService<IMigrator>();
        // This test database has no requests; recreate the previous schema before testing upgrade.
        await RemoveNewAcademicGrants(db);
        await migrator.MigrateAsync("20261110120120_AcademicPerformance");
        await migrator.MigrateAsync();
        Assert.Equal(users, await db.Users.CountAsync());
        Assert.Equal(grades, await db.Set<Dean.Api.Modules.AcademicPerformance.AcademicGrade>().CountAsync());
        Assert.Empty(await db.Set<StudentRequest>().ToArrayAsync());
    }
    [Fact]
    public async Task NotificationsPersistAndAnnouncementsRequirePermission()
    {
        await using var env = await TestApp.Create();
        // Publishing is an explicit duty for this test, not a default teaching/dean privilege.
        using (var scope = env.Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var publisher = await db.Users.SingleAsync(x => x.Email == "staff@demo.invalid");
            db.StaffGrants.Add(new() { Id = Guid.NewGuid(), UserId = publisher.Id, UniversityId = publisher.UniversityId, Permission = Permissions.AnnouncementsPublish });
            await db.SaveChangesAsync();
        }
        using var student = await env.Login("student1@demo.invalid", env.Password1);
        using var other = await env.Login("student2@demo.invalid", env.Password2);
        using var staff = await env.Login("staff@demo.invalid", env.StaffPassword);
        using var anon = env.Factory.CreateClient();
        const string feed = "/api/notifications/student";
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(feed)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(feed)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await student.GetAsync(feed)).StatusCode);
        await Csrf(student); await Csrf(staff);
        using (var scope = env.Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var target = await db.Users.SingleAsync(x => x.Email == "student1@demo.invalid");
            for (var i = 0; i < 2; i++)
                db.Add(new Dean.Api.Modules.Notifications.Message { Id = Guid.NewGuid(), UniversityId = target.UniversityId,
                    StudentId = target.Id, EventKey = $"grade:{i}", Category = "grade", Title = "Оценка", Text = "Тест", CreatedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
        }
        var data = (await student.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>(feed))!;
        Assert.Equal(2, data["unreadCount"]!.GetValue<int>());
        var id = data["items"]![0]!["id"]!.GetValue<string>();
        await Csrf(other);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PostAsync($"{feed}/{id}/read", null)).StatusCode);
        using (var scope = env.Factory.Services.CreateScope()) {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var foreignUniversity = Guid.NewGuid(); var foreignMessage = Guid.NewGuid();
            db.Universities.Add(new() { Id = foreignUniversity, Name = "Foreign" });
            db.Add(new Dean.Api.Modules.Notifications.Message { Id = foreignMessage, UniversityId = foreignUniversity, EventKey = "foreign", Category = "announcement", Title = "Hidden", Text = "Hidden", CreatedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
            Assert.Equal(HttpStatusCode.NotFound, (await student.PostAsync($"{feed}/{foreignMessage}/read", null)).StatusCode);
            Assert.DoesNotContain("Hidden", await student.GetStringAsync(feed));
        }
        Assert.Equal(HttpStatusCode.NoContent, (await student.PostAsync($"{feed}/{id}/read", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await student.PostAsync($"{feed}/{id}/read", null)).StatusCode);
        using var fresh = await env.Login("student1@demo.invalid", env.Password1);
        Assert.Equal(1, (await fresh.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>(feed))!["unreadCount"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.BadRequest, (await fresh.PostAsync(feed + "/read-all", null)).StatusCode);
        await Csrf(fresh);
        Assert.Equal(HttpStatusCode.NoContent, (await fresh.PostAsync(feed + "/read-all", null)).StatusCode);
        Assert.Equal(0, (await fresh.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>(feed))!["unreadCount"]!.GetValue<int>());
        const string publish = "/api/notifications/staff/announcements";
        var input = new { operationId = Guid.NewGuid(), title = "Объявление", text = "Текст" };
        Assert.Equal(HttpStatusCode.Forbidden, (await student.PostAsJsonAsync(publish, input)).StatusCode);
        using var noCsrf = await env.Login("staff@demo.invalid", env.StaffPassword);
        Assert.Equal(HttpStatusCode.BadRequest, (await noCsrf.PostAsJsonAsync(publish, input)).StatusCode);
        var publications = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => staff.PostAsJsonAsync(publish, input)));
        Assert.Single(publications, x => x.StatusCode == HttpStatusCode.Created);
        Assert.All(publications, x => Assert.True(x.IsSuccessStatusCode));
        Assert.Equal(HttpStatusCode.OK, (await staff.PostAsJsonAsync(publish, input)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await staff.PostAsJsonAsync(publish, new { input.operationId, title = "Другой", input.text })).StatusCode);
        Assert.Equal(1, (await fresh.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>(feed))!["unreadCount"]!.GetValue<int>());
        Assert.Equal(1, (await other.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>(feed))!["unreadCount"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.BadRequest, (await staff.PostAsJsonAsync(publish, new { operationId = Guid.NewGuid(), title = " ", text = "Text" })).StatusCode);
        using (var scope = env.Factory.Services.CreateScope()) {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.StaffGrants.RemoveRange(db.StaffGrants.Where(x => x.Permission == Permissions.AnnouncementsPublish)); await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.PostAsJsonAsync(publish, new { operationId = Guid.NewGuid(), title = "Title", text = "Text" })).StatusCode);
    }

    private static Task<int> RemoveNewAcademicGrants(AppDbContext db) => db.StaffGrants
        .Where(g => g.Permission == Permissions.GradesRead || g.Permission == Permissions.JournalWrite || g.Permission == Permissions.GradesCorrect)
        .ExecuteDeleteAsync();

    private static async Task Csrf(HttpClient client)
    {
        var token = (await client.GetFromJsonAsync<CsrfResponse>("/api/identity/csrf"))!;
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN", token.Token);
    }

    private sealed class TestClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 11, 10, 12, 0, 0, TimeSpan.Zero);
    }

    private sealed class TestApp : IAsyncDisposable
    {
        private readonly string name = "slice8_test_" + Guid.NewGuid().ToString("N");
        private string admin = "";
        public WebApplicationFactory<Program> Factory { get; private set; } = null!;
        public IConfiguration Config { get; private set; } = null!;
        public string Password1 { get; } = Guid.NewGuid() + "Aa!1";
        public string Password2 { get; } = Guid.NewGuid() + "Bb!2";
        public string StaffPassword { get; } = Guid.NewGuid() + "Cc!3";
        public static async Task<TestApp> Create()
        {
            var result = new TestApp();
            var connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("TEST_DATABASE") ?? throw new Exception("TEST_DATABASE must reference disposable PostgreSQL"));
            // Every test uses its own freshly created database, including when run in parallel with IdentityTests.
            connection.Database = "postgres";
            result.admin = connection.ConnectionString;
            await using (var admin = new NpgsqlConnection(result.admin))
            {
                await admin.OpenAsync();
                await new NpgsqlCommand($"CREATE DATABASE \"{result.name}\"", admin).ExecuteNonQueryAsync();
            }
            connection.Database = result.name;
            result.Config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Database"] = connection.ConnectionString, ["Demo:Enabled"] = "true",
                ["Demo:Password1"] = result.Password1, ["Demo:Password2"] = result.Password2, ["Demo:StaffPassword"] = result.StaffPassword,
                ["DataProtection:Path"] = Path.Combine(Path.GetTempPath(), result.name + "_keys")
            }).Build();
            try
            {
                result.Factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseEnvironment("Development")
                    .ConfigureAppConfiguration((_, c) => c.AddConfiguration(result.Config))
                    .ConfigureServices(s => s.AddSingleton<TimeProvider>(new TestClock())));
                await DemoSeed.Run(result.Factory.Services, result.Config);
                return result;
            }
            catch { await result.DisposeAsync(); throw; }
        }
        public async Task<HttpClient> Login(string email, string password)
        {
            var client = Factory.CreateClient();
            await Csrf(client);
            Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync("/api/identity/login", new LoginRequest(email, password))).StatusCode);
            return client;
        }
        public async ValueTask DisposeAsync()
        {
            if (Factory is not null) await Factory.DisposeAsync();
            await using var connection = new NpgsqlConnection(admin);
            await connection.OpenAsync();
            await new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{name}\" WITH (FORCE)", connection).ExecuteNonQueryAsync();
        }
    }
}
