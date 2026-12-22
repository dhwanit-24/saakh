import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Port 5173 is fixed: it is the address on Supabase's sign-in redirect list.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
