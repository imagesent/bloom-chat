import { useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

function PwaStatus() {
  const [registrationError, setRegistrationError] = useState(false)
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisterError(error) {
      console.error('Bloom service worker registration failed:', error)
      setRegistrationError(true)
    },
  })

  const close = () => {
    setOfflineReady(false)
    setNeedRefresh(false)
    setRegistrationError(false)
  }

  if (!offlineReady && !needRefresh && !registrationError) return null

  return (
    <aside className="pwa-status" role="status" aria-live="polite">
      <p>
        {needRefresh
          ? 'A Bloom update is ready.'
          : registrationError
            ? 'Offline app setup could not start in this browser.'
            : 'Bloom is ready to open offline. Signing in still needs internet.'}
      </p>
      {needRefresh && (
        <button className="pwa-status-action" onClick={() => updateServiceWorker(true)}>
          Update now
        </button>
      )}
      <button className="pwa-status-dismiss" onClick={close} aria-label="Dismiss message">
        Dismiss
      </button>
    </aside>
  )
}

export default PwaStatus
