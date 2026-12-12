import { defineOpenAPIConnection } from "eve/connections";

export default defineOpenAPIConnection({
  baseUrl: process.env.FLATHUNT_API_URL || "http://127.0.0.1:8000",
  description:
    "FlatHunt AI FastAPI backend for SQLite property persistence, ImageHash duplicate detection, deterministic financial breakdowns, PyMuPDF agreement analysis, and Google Maps/mock commute estimation.",
  operations: {
    allow: ["getDashboard", "listListings", "compareListings", "calculateFinance", "getApprovals"],
  },
  spec: {
    openapi: "3.0.3",
    info: {
      title: "FlatHunt AI Backend API",
      version: "1.0.0",
    },
    paths: {
      "/api/dashboard": {
        get: {
          operationId: "getDashboard",
          summary: "Fetch FlatHunt AI dashboard KPIs, shortlist, warnings, and upcoming visits",
          responses: { "200": { description: "Dashboard summary JSON" } },
        },
      },
      "/api/listings": {
        get: {
          operationId: "listListings",
          summary: "List analysed property listings and suspected duplicate groups",
          parameters: [
            { name: "risk", in: "query", required: false, schema: { type: "string" } },
            { name: "max_rent", in: "query", required: false, schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Listings array and duplicate groups" } },
        },
      },
      "/api/listings/compare": {
        post: {
          operationId: "compareListings",
          summary: "Compare two or more properties by rent, upfront cost, commute, and risks",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    codes: { type: "array", items: { type: "string" } },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Side-by-side comparison" } },
        },
      },
      "/api/finance/calculate": {
        post: {
          operationId: "calculateFinance",
          summary: "Compute deterministic 11-month rental cost",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    property_id: { type: "integer" },
                    monthly_rent: { type: "number" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Financial breakdown" } },
        },
      },
      "/api/approvals": {
        get: {
          operationId: "getApprovals",
          summary: "Read pending and decided human-in-the-loop approval audit logs",
          responses: { "200": { description: "Approval records" } },
        },
      },
    },
  },
});
