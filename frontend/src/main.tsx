import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import App from './pages/App';
import Learn from './pages/Learn';
import Chat from './pages/Chat';
import Progress from './pages/Progress';
import './index.css';

const router = createBrowserRouter([
  { path: '/', element: <App /> },
  { path: '/learn', element: <Learn /> },
  { path: '/chat', element: <Chat /> },
  { path: '/progress', element: <Progress /> },
]);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
