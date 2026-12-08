import { Pool } from 'pg';
import dotenv from 'dotenv';
import { maskErrorFields } from '../utils/maskAddresses';

dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('error', (err: Error) => {
  console.error('Unexpected error on idle client', err);
  process.exit(-1);
});

export const query = async (text: string, params?: any[]) => {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    // Only log in development or for slow queries (>100ms)
    if (process.env.NODE_ENV === 'development' || duration > 100) {
      console.log('Executed query', { text: text.substring(0, 100), duration, rows: res.rowCount });
    }
    return res;
  } catch (error) {
    // Postgres quotes the value it refused: "Key (email)=(...) already exists".
    maskErrorFields(error);
    console.error('Database query error:', error);
    throw error;
  }
};

export const getClient = () => {
  return pool.connect();
};

export default pool;
