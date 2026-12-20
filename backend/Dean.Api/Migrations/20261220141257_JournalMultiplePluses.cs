using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Dean.Api.Migrations
{
    /// <inheritdoc />
    public partial class JournalMultiplePluses : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "PlusCount",
                table: "LessonJournalEntry",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.Sql("UPDATE \"LessonJournalEntry\" SET \"PlusCount\" = 1 WHERE \"Activity\" = 1");

            migrationBuilder.AddCheckConstraint(
                name: "CK_Journal_PlusCount",
                table: "LessonJournalEntry",
                sql: "\"PlusCount\" >= 0");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_Journal_PlusCount",
                table: "LessonJournalEntry");

            migrationBuilder.DropColumn(
                name: "PlusCount",
                table: "LessonJournalEntry");
        }
    }
}
