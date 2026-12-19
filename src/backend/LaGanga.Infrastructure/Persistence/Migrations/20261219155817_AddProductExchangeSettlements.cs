using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LaGanga.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddProductExchangeSettlements : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "DifferenceNio",
                schema: "sales",
                table: "sale_exchanges",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "Kind",
                schema: "sales",
                table: "sale_exchanges",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "Variant");

            migrationBuilder.AddColumn<decimal>(
                name: "NewTotalNio",
                schema: "sales",
                table: "sale_exchanges",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<decimal>(
                name: "ReturnedCreditNio",
                schema: "sales",
                table: "sale_exchanges",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "SettlementBank",
                schema: "sales",
                table: "sale_exchanges",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SettlementMethod",
                schema: "sales",
                table: "sale_exchanges",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SettlementReference",
                schema: "sales",
                table: "sale_exchanges",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "DifferenceNio",
                schema: "sales",
                table: "sale_exchange_lines",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<string>(
                name: "NewProductName",
                schema: "sales",
                table: "sale_exchange_lines",
                type: "character varying(200)",
                maxLength: 200,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<decimal>(
                name: "NewUnitPriceNio",
                schema: "sales",
                table: "sale_exchange_lines",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<decimal>(
                name: "ReturnedCreditUnitNio",
                schema: "sales",
                table: "sale_exchange_lines",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<decimal>(
                name: "ReturnedDiscountPerUnitNio",
                schema: "sales",
                table: "sale_exchange_lines",
                type: "numeric(18,2)",
                precision: 18,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.Sql("""
                UPDATE sales.sale_exchange_lines
                SET "NewProductName" = "ProductName",
                    "ReturnedCreditUnitNio" = "UnitPrice",
                    "NewUnitPriceNio" = "UnitPrice"
                WHERE "NewProductName" = '';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "DifferenceNio",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "Kind",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "NewTotalNio",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "ReturnedCreditNio",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "SettlementBank",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "SettlementMethod",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "SettlementReference",
                schema: "sales",
                table: "sale_exchanges");

            migrationBuilder.DropColumn(
                name: "DifferenceNio",
                schema: "sales",
                table: "sale_exchange_lines");

            migrationBuilder.DropColumn(
                name: "NewProductName",
                schema: "sales",
                table: "sale_exchange_lines");

            migrationBuilder.DropColumn(
                name: "NewUnitPriceNio",
                schema: "sales",
                table: "sale_exchange_lines");

            migrationBuilder.DropColumn(
                name: "ReturnedCreditUnitNio",
                schema: "sales",
                table: "sale_exchange_lines");

            migrationBuilder.DropColumn(
                name: "ReturnedDiscountPerUnitNio",
                schema: "sales",
                table: "sale_exchange_lines");
        }
    }
}
