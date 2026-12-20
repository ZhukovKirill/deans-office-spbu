using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Dean.Api.Migrations
{
    /// <inheritdoc />
    public partial class CourseAssessmentRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "RequiresFinalAttendance",
                table: "CoursePointPlan",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "Position",
                table: "CoursePointComponent",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "CourseFinalAttendance",
                columns: table => new
                {
                    UniversityId = table.Column<Guid>(type: "uuid", nullable: false),
                    CourseId = table.Column<Guid>(type: "uuid", nullable: false),
                    StudentId = table.Column<string>(type: "text", nullable: false),
                    GroupId = table.Column<Guid>(type: "uuid", nullable: false),
                    Present = table.Column<bool>(type: "boolean", nullable: true),
                    Version = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CourseFinalAttendance", x => new { x.CourseId, x.UniversityId, x.StudentId });
                    table.ForeignKey(
                        name: "FK_CourseFinalAttendance_AcademicCourse_CourseId_GroupId_Unive~",
                        columns: x => new { x.CourseId, x.GroupId, x.UniversityId },
                        principalTable: "AcademicCourse",
                        principalColumns: new[] { "Id", "GroupId", "UniversityId" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_CourseFinalAttendance_StudentProfiles_StudentId_GroupId_Uni~",
                        columns: x => new { x.StudentId, x.GroupId, x.UniversityId },
                        principalTable: "StudentProfiles",
                        principalColumns: new[] { "UserId", "StudyGroupId", "UniversityId" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_CourseFinalAttendance_CourseId_GroupId_UniversityId",
                table: "CourseFinalAttendance",
                columns: new[] { "CourseId", "GroupId", "UniversityId" });

            migrationBuilder.CreateIndex(
                name: "IX_CourseFinalAttendance_StudentId_GroupId_UniversityId",
                table: "CourseFinalAttendance",
                columns: new[] { "StudentId", "GroupId", "UniversityId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "CourseFinalAttendance");

            migrationBuilder.DropColumn(
                name: "RequiresFinalAttendance",
                table: "CoursePointPlan");

            migrationBuilder.DropColumn(
                name: "Position",
                table: "CoursePointComponent");
        }
    }
}
