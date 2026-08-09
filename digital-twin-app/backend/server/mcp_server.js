import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "pg";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, "..", "data");

dotenv.config({ path: path.join(__dirname, '..', '.env') });
const { Pool } = pkg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const server = new Server(
  {
    name: "digital-twin-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "get_esb_outages",
        description: "Get the national time-series data for ESB power outages during Storm Eowyn (Not location-wise)",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_social_power",
        description: "Get the national time-series data for social sensing power impacts (Not location-wise)",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_social_geo",
        description: "Get the location-wise data and geographic summary for power outages, structural damage, and other impacts.",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_app_info",
        description: "Get the README and general information about the Digital Twin app",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      }
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "get_esb_outages") {
    try {
      const res = await pool.query("SELECT esb_outage_data FROM storm_metadata WHERE storm_id = 'eowyn'");
      return {
        content: [{ type: "text", text: JSON.stringify(res.rows[0]?.esb_outage_data || []) }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_power") {
    try {
      const res = await pool.query("SELECT social_power_data FROM storm_metadata WHERE storm_id = 'eowyn'");
      return {
        content: [{ type: "text", text: JSON.stringify(res.rows[0]?.social_power_data || []) }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_geo") {
    try {
      const result = await pool.query(`
        SELECT jsonb_build_object(
          'type',     'FeatureCollection',
          'features', jsonb_agg(features.feature)
        ) as geojson
        FROM (
          SELECT jsonb_build_object(
            'type',       'Feature',
            'id',         id,
            'geometry',   ST_AsGeoJSON(geom)::jsonb,
            'properties', properties
          ) as feature
          FROM social_impacts
          WHERE storm_id = 'eowyn'
        ) features;
      `);
      return {
        content: [{ type: "text", text: JSON.stringify(result.rows[0]?.geojson || { type: 'FeatureCollection', features: [] }) }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_app_info") {
    try {
      const data = await fs.readFile(path.join(__dirname, "..", "README_TWIN.md"), "utf8");
      return {
        content: [{ type: "text", text: data }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  throw new Error(`Tool not found: ${request.params.name}`);
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Digital Twin MCP Server running on stdio");
}

run().catch(console.error);
