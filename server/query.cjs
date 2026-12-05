const { Client } = require('pg')
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is required.')
}
const client = new Client({ connectionString: process.env.DATABASE_URL })
async function main() {
  await client.connect()
  const res = await client.query("SELECT id, status, \"studentName\", \"studentId\", \"enrollmentNumber\" FROM \"Enrollment\" WHERE \"studentName\" ILIKE '%TESTGLA%'")
  console.log("Enrollments:", res.rows)
  const students = await client.query("SELECT id, status, name, \"enrollmentNo\", \"centerId\" FROM \"Student\" WHERE name ILIKE '%TESTGLA%'")
  console.log("Students:", students.rows)
  await client.end()
}
main().catch(console.error)
