using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LaGanga.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ExternalPartnerClosing : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsExternal",
                schema: "inventory",
                table: "partners",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            // Clasificación inicial de los socios existentes. El nombre normalizado es único.
            migrationBuilder.Sql(
                """
                UPDATE inventory.partners
                SET "IsExternal" = TRUE, "Version" = "Version" + 1
                WHERE "NormalizedName" = 'NAZARET';
                """);

            migrationBuilder.CreateTable(
                name: "external_shares",
                schema: "sales",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    SaleId = table.Column<Guid>(type: "uuid", nullable: true),
                    ExchangeId = table.Column<Guid>(type: "uuid", nullable: true),
                    OriginalNumber = table.Column<long>(type: "bigint", nullable: true),
                    AllocationId = table.Column<Guid>(type: "uuid", nullable: false),
                    PartnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    PartnerName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    ProductName = table.Column<string>(type: "text", nullable: false),
                    Quantity = table.Column<int>(type: "integer", nullable: false),
                    GrossNio = table.Column<decimal>(type: "numeric(18,2)", precision: 18, scale: 2, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_external_shares", x => x.Id);
                    table.CheckConstraint("CK_external_shares_origin", "(\"SaleId\" IS NULL) <> (\"ExchangeId\" IS NULL)");
                    table.ForeignKey(
                        name: "FK_external_shares_partners_PartnerId",
                        column: x => x.PartnerId,
                        principalSchema: "inventory",
                        principalTable: "partners",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_external_shares_sale_exchanges_ExchangeId",
                        column: x => x.ExchangeId,
                        principalSchema: "sales",
                        principalTable: "sale_exchanges",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_external_shares_sales_SaleId",
                        column: x => x.SaleId,
                        principalSchema: "sales",
                        principalTable: "sales",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_external_shares_ExchangeId",
                schema: "sales",
                table: "external_shares",
                column: "ExchangeId");

            migrationBuilder.CreateIndex(
                name: "IX_external_shares_PartnerId",
                schema: "sales",
                table: "external_shares",
                column: "PartnerId");

            migrationBuilder.CreateIndex(
                name: "IX_external_shares_SaleId_AllocationId",
                schema: "sales",
                table: "external_shares",
                columns: ["SaleId", "AllocationId"],
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "external_shares",
                schema: "sales");

            migrationBuilder.DropColumn(
                name: "IsExternal",
                schema: "inventory",
                table: "partners");
        }
    }
}
