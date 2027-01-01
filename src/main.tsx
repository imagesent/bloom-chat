import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import PwaStatus from './PwaStatus'
import './index.css'
import './renovation.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <>
      <App />
      <PwaStatus />
    </>
  </React.StrictMode>,
)
