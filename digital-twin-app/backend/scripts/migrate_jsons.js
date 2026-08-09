import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import pkg from 'pg';
const { Client } = pkg;
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const frontendPublicDir = path.join(__dirname, "..", "..", "frontend", "public");

async function run() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    keepAlive: true
  });

  await client.connect();
  console.log("Connected to DB");

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS static_json (
        id VARCHAR PRIMARY KEY,
        data JSONB
      );
    `);

    const filesToMigrate = [
      'era5_wind.json',
      'exposure_stats.json',
      'fci_overlays.json',
      'height_crosscheck.json',
      'buildings_gba.geojson'
    ];

    for (const filename of filesToMigrate) {
      console.log(`Processing ${filename}...`);
      const content = await fs.readFile(path.join(frontendPublicDir, filename), "utf8");
      
      const data = JSON.parse(content);

      await client.query(`
        INSERT INTO static_json (id, data)
        VALUES ($1, $2)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data;
      `, [filename, JSON.stringify(data)]);
      
      console.log(`Saved ${filename} to database.`);
    }

    console.log("Migration finished successfully!");
  } catch (err) {
    console.error("Migration error:", err);
  } finally {
    await client.end();
  }
}

run();
