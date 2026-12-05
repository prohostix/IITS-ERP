import pg from 'pg';

async function test() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL
  });
  
  try {
    await client.connect();
    console.log('Successfully connected to Postgres server on port 5436');
    const res = await client.query('SELECT datname FROM pg_database');
    console.log('Available databases:');
    res.rows.forEach(row => console.log(` - ${row.datname}`));
    await client.end();
  } catch (err) {
    console.error('Connection error:', err.message);
  }
}

test();
