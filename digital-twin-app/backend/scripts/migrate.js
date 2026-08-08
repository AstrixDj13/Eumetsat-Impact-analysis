import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import pkg from 'pg';
const { Client } = pkg;
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const dataDir = path.join(__dirname, "..", "data");

async function run() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    keepAlive: true
  });

  client.on('error', err => {
    console.error('Unexpected error on idle client', err);
  });

  await client.connect();
  console.log("Connected to DB via Mobile Hotspot!");

  try {
    console.log("Enabling PostGIS...");
    await client.query(`CREATE EXTENSION IF NOT EXISTS postgis;`);

    console.log("Creating tables...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS storms (
        id VARCHAR PRIMARY KEY,
        name VARCHAR
      );

      CREATE TABLE IF NOT EXISTS storm_metadata (
        storm_id VARCHAR PRIMARY KEY,
        esb_peak INTEGER,
        social_power_data JSONB,
        esb_outage_data JSONB
      );

      CREATE TABLE IF NOT EXISTS social_impacts (
        id VARCHAR,
        storm_id VARCHAR,
        geom GEOMETRY(Point, 4326),
        properties JSONB,
        PRIMARY KEY (id, storm_id)
      );

      CREATE TABLE IF NOT EXISTS buildings (
        id SERIAL PRIMARY KEY,
        storm_id VARCHAR,
        geom GEOMETRY(MultiPolygon, 4326),
        properties JSONB
      );
    `);

    await client.query(`
      INSERT INTO storms (id, name) VALUES ('eowyn', 'Storm Eowyn')
      ON CONFLICT (id) DO NOTHING;
    `);

    console.log("Reading metadata files...");
    const esbOutageStr = await fs.readFile(path.join(dataDir, "esb_outage.json"), "utf8");
    const socialPowerStr = await fs.readFile(path.join(dataDir, "social_power.json"), "utf8");
    
    console.log("Inserting metadata...");
    await client.query(`
      INSERT INTO storm_metadata (storm_id, esb_peak, social_power_data, esb_outage_data)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (storm_id) DO UPDATE SET 
        esb_peak = EXCLUDED.esb_peak,
        social_power_data = EXCLUDED.social_power_data,
        esb_outage_data = EXCLUDED.esb_outage_data;
    `, ['eowyn', JSON.parse(esbOutageStr).peak, JSON.stringify(JSON.parse(socialPowerStr).series), JSON.stringify(JSON.parse(esbOutageStr).series)]);

    console.log("Reading social impacts...");
    const geoStr = await fs.readFile(path.join(dataDir, "storm_eowyn_digital_twin.geojson"), "utf8");
    const geoData = JSON.parse(geoStr);

    console.log("Inserting social impacts...");
    for (const feature of geoData.features) {
      if (feature.geometry && feature.geometry.coordinates) {
        const [lng, lat] = feature.geometry.coordinates;
        await client.query(`
          INSERT INTO social_impacts (id, storm_id, geom, properties)
          VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5)
          ON CONFLICT (id, storm_id) DO UPDATE SET
            geom = EXCLUDED.geom,
            properties = EXCLUDED.properties;
        `, [feature.properties.record_id, 'eowyn', lng, lat, JSON.stringify(feature.properties)]);
      }
    }
    console.log("Social impacts inserted.");

    const countRes = await client.query(`SELECT count(*) FROM buildings WHERE storm_id = 'eowyn'`);
    const currentCount = parseInt(countRes.rows[0].count);
    if (currentCount >= 132226) {
      console.log(`Found ${currentCount} buildings already in DB. Skipping building insertion.`);
    } else {
      console.log(`Found ${currentCount} buildings in DB. Resuming insertion...`);
      // Read the massive buildings file
      const bldgPath = path.join(dataDir, "..", "..", "frontend", "public", "buildings.geojson");
      const bldgStr = await fs.readFile(bldgPath, "utf8");
      const bldgData = JSON.parse(bldgStr);
      
      console.log(`Inserting remaining buildings in batches...`);
      // We will batch insert to avoid overwhelming the connection
      const batchSize = 1000;
      for (let i = currentCount; i < bldgData.features.length; i += batchSize) {
        const batch = bldgData.features.slice(i, i + batchSize);
        await client.query('BEGIN');
        for (const feature of batch) {
           if (feature.geometry && feature.geometry.coordinates) {
             // Convert GeoJSON geometry to PostGIS string using ST_GeomFromGeoJSON
             await client.query(`
                INSERT INTO buildings (storm_id, geom, properties)
                VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), $3)
             `, ['eowyn', JSON.stringify(feature.geometry), JSON.stringify(feature.properties)]);
           }
        }
        await client.query('COMMIT');
        console.log(`Inserted buildings ${i} to ${i + batch.length} of ${bldgData.features.length}`);
      }
    }

    console.log("Migration completely finished!");
  } catch (err) {
    console.error("Migration error:", err);
  } finally {
    await client.end();
  }
}

run();
