import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { App } from './App'
import './styles.css'
import { AuthProvider } from './auth'
import { CallProvider } from './lib/CallContext'
import { ViewAsProvider } from './lib/viewAs'

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<HashRouter>
			<AuthProvider>
				<ViewAsProvider>
					<CallProvider>
						<App />
					</CallProvider>
				</ViewAsProvider>
			</AuthProvider>
		</HashRouter>
	</StrictMode>
)
