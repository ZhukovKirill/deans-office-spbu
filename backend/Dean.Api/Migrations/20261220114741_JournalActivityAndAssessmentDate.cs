using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Dean.Api.Migrations
{
    /// <inheritdoc />
    public partial class JournalActivityAndAssessmentDate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "Activity",
                table: "LessonJournalEntry",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<DateOnly>(
                name: "Date",
                table: "CoursePointComponent",
                type: "date",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "CK_Journal_Activity",
                table: "LessonJournalEntry",
                sql: "\"Activity\" IN (0,1,2)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_Journal_Activity",
                table: "LessonJournalEntry");

            migrationBuilder.DropColumn(
                name: "Activity",
                table: "LessonJournalEntry");

            migrationBuilder.DropColumn(
                name: "Date",
                table: "CoursePointComponent");
        }
    }
}
