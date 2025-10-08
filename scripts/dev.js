// scripts/dev.js
// Cross-platform one-command runner for backend (FastAPI) + frontend (Vite).
// Usage: npm start
const { spawn } = require('child_process');
const { existsSync } = require('fs');
const { join } = require('path');

function pickPythonCandidates() {
  // Try common launchers in order
  return process.platform === 'win32' ? ['py', 'python', 'python3'] : ['python3', 'python'];
}

function run(cmd, args, opts) {
  const p = spawn(cmd, args, { stdio: 'inherit', shell: true, ...opts });
  p.on('error', (e) => console.error(`[runner] failed to start ${cmd}:`, e.message));
  return p;
}

async function detectPython() {
  const candidates = pickPythonCandidates();
  for (const c of candidates) {
    try {
      const p = spawn(c, ['--version'], { stdio: 'ignore', shell: true });
      await new Promise((res) => p.on('exit', res));
      return c;
    } catch (e) {}
  }
  throw new Error('No Python executable found (tried python3, python, py).');
}

(async () => {
  try {
    const py = await detectPython();
    const repoRoot = process.cwd();
    const backendDir = join(repoRoot, 'backend');
    const frontendDir = join(repoRoot, 'frontend');

    // Prepare venv
    const venvDir = join(backendDir, '.venv');
    if (!existsSync(venvDir)) {
      console.log('🧪 Creating Python venv...');
      await new Promise((res, rej) => {
        const p = run(py, ['-m', 'venv', venvDir]);
        p.on('exit', (code) => code === 0 ? res() : rej(new Error('venv create failed')));
      });
    }

    // Pip path
    const pipPath = process.platform === 'win32' ? join(venvDir, 'Scripts', 'pip') : join(venvDir, 'bin', 'pip');
    const pyPath  = process.platform === 'win32' ? join(venvDir, 'Scripts', 'python') : join(venvDir, 'bin', 'python');

    // Install backend deps
    console.log('📦 Installing backend dependencies...');
    await new Promise((res, rej) => {
      const p = run(pipPath, ['install', '-r', 'backend/requirements.txt']);
      p.on('exit', (code) => code === 0 ? res() : rej(new Error('pip install failed')));
    });

    // Start backend
    console.log('🚀 Starting FastAPI (http://localhost:8000)...');
    const back = run(pyPath, ['-m', 'uvicorn', 'main:app', '--reload', '--port', '8000'], { cwd: backendDir });

    // Install frontend deps (once)
    console.log('💻 Installing frontend deps...');
    await new Promise((res, rej) => {
      const p = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install'], { cwd: frontendDir });
      p.on('exit', (code) => code === 0 ? res() : rej(new Error('npm install (frontend) failed')));
    });

    // Start frontend
    console.log('🌐 Starting Vite (http://localhost:5173)...');
    const front = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], { cwd: frontendDir });

    // Handle exits
    const cleanup = () => {
      try { back.kill(); } catch {}
      try { front.kill(); } catch {}
    };
    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);

    // Keep process alive while either is running
    back.on('exit', (code) => {
      console.log(`Backend exited with code ${code}`);
      cleanup();
      process.exit(code || 0);
    });
    front.on('exit', (code) => {
      console.log(`Frontend exited with code ${code}`);
      // Don't exit immediately; wait for backend or kill after short delay
      setTimeout(() => { cleanup(); process.exit(code || 0); }, 200);
    });
  } catch (err) {
    console.error('❌ Startup failed:', err.message);
    process.exit(1);
  }
})();
