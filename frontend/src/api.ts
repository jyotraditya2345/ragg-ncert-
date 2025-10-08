import axios from 'axios';

const DEFAULT_BASE = 'http://127.0.0.1:8000';

export const API_BASE = import.meta.env.VITE_API_BASE || DEFAULT_BASE;

export const api = axios.create({
  baseURL: API_BASE,
});
