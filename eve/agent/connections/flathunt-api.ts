import { defineOpenAPIConnection } from "eve/connections";
import { always, never } from "eve/tools/approval";

export default defineOpenAPIConnection({
  baseUrl: process.env.FLATHUNT_API_URL || "http://127.0.0.1:8000",
  description:
    "FlatHunt AI FastAPI backend for tenant-isolated property persistence, ImageHash duplicate detection, deterministic financial & flatmate-split breakdowns, PyMuPDF agreement analysis, live Google/OSRM commute routing, and weekend visit itineraries.",
  auth: {
    principalType: "app",
    getToken: async () => ({
      token: process.env.FLATHUNT_API_KEY || "",
    }),
  },
  approval: ({ toolName }) => (toolName.endsWith("decideApproval") ? "user-approval" : "not-applicable"),
  operations: {
    allow: [
      "getDashboard",
      "listListings",
      "bulkImportWhatsapp",
      "compareListings",
      "calculateFinance",
      "analyseCommute",
      "nearbyEssentials",
      "getVisits",
      "getApprovals",
      "decideApproval",
    ],
  },
  spec: {
    openapi: "3.0.3",
    info: {
      title: "FlatHunt AI Backend API",
      version: "2.0.0",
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
            { name: "bhk", in: "query", required: false, schema: { type: "string" } },
            { name: "search", in: "query", required: false, schema: { type: "string" } },
            { name: "sort_by", in: "query", required: false, schema: { type: "string" } },
            { name: "max_rent", in: "query", required: false, schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Listings array and duplicate groups" } },
        },
      },
      "/api/listings/bulk-whatsapp": {
        post: {
          operationId: "bulkImportWhatsapp",
          summary: "Split and parse a multi-listing WhatsApp or portal dump into structured properties",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    raw_text: { type: "string" },
                    source: { type: "string" },
                    city_hint: { type: "string" },
                    save_directly: { type: "boolean" },
                  },
                  required: ["raw_text"],
                },
              },
            },
          },
          responses: { "200": { description: "Parsed/saved bulk listings" } },
        },
      },
      "/api/listings/compare": {
        post: {
          operationId: "compareListings",
          summary: "Compare two or more properties by rent, upfront cost, commute, restrictions, and agreement risks",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    codes: { type: "array", items: { type: "string" } },
                    property_ids: { type: "array", items: { type: "integer" } },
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
          summary: "Compute deterministic lease total, upfront cash, and flatmate staggered split cost",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    property_id: { type: "integer" },
                    monthly_rent: { type: "number" },
                    deposit: { type: "number" },
                    deposit_months: { type: "number" },
                    maintenance: { type: "number" },
                    maintenance_specified: { type: "boolean" },
                    brokerage: { type: "number" },
                    painting_deduction_months: { type: "number" },
                    lock_in_months: { type: "integer" },
                    lease_months: { type: "integer" },
                    monthly_commute_cost: { type: "number" },
                    flatmate_count: { type: "integer" },
                    flatmate_joins_month: { type: "integer" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Financial breakdown" } },
        },
      },
      "/api/commute/analyse": {
        post: {
          operationId: "analyseCommute",
          summary: "Evaluate morning/evening peak and off-peak commutes plus road polylines to the user's workplace",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    property_ids: { type: "array", items: { type: "integer" } },
                    include_road_geometry: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Commute breakdown per property" } },
        },
      },
      "/api/maps/nearby": {
        get: {
          operationId: "nearbyEssentials",
          summary: "Fetch nearby Metro/transit stops, supermarkets, and hospitals around a property",
          parameters: [{ name: "property_id", in: "query", required: true, schema: { type: "integer" } }],
          responses: { "200": { description: "Nearby essentials and walk minutes" } },
        },
      },
      "/api/visits": {
        get: {
          operationId: "getVisits",
          summary: "Fetch Saturday/Sunday weekend visit schedule with route legs and checklists",
          responses: { "200": { description: "Weekend visit schedule" } },
        },
      },
      "/api/approvals": {
        get: {
          operationId: "getApprovals",
          summary: "Read pending and decided human-in-the-loop approval audit logs",
          responses: { "200": { description: "Approval records" } },
        },
        post: {
          operationId: "decideApproval",
          summary: "Record human approval or rejection decision for a queued message or token warning",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    approval_id: { type: "integer" },
                    decision: { type: "string", enum: ["approved", "rejected", "pending"] },
                    edited_text: { type: "string" },
                    reviewer_note: { type: "string" },
                  },
                  required: ["approval_id", "decision"],
                },
              },
            },
          },
          responses: { "200": { description: "Recorded approval decision" } },
        },
      },
    },
  },
});
