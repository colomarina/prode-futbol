import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './index.css'
import './App.css'
import App from './App'

const root = document.getElementById('root')
// Sin el nodo no hay dónde montar nada: es un `index.html` roto, no un caso a manejar.
if (!root) throw new Error('Falta el elemento #root en index.html')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
