import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import ChatApp from './ChatApp'
import { isSupabaseConfigured, supabase } from './lib/supabase'

type AuthMode = 'login' | 'signup' | 'reset'

function TropasMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`tropas-mark${small ? ' tropas-mark-small' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 40 40">
        <rect width="40" height="40" rx="13" fill="currentColor" />
        <path d="M10 11h20v5h-7.5v13h-5V16H10z" fill="#fff" />
      </svg>
    </span>
  )
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [recoveringPassword, setRecoveringPassword] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [passwordUpdated, setPasswordUpdated] = useState(false)
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const savedTheme = window.localStorage.getItem('tropas-theme')
        ?? window.localStorage.getItem('bloom-theme')
      return savedTheme === 'dark' ? 'dark' : 'light'
    } catch (storageError) {
      console.warn('Tropas could not read the saved theme preference:', storageError)
      return 'light'
    }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem('tropas-theme', theme)
    } catch (storageError) {
      console.warn('Tropas could not save the theme preference:', storageError)
    }
  }, [theme])

  useEffect(() => {
    if (!supabase) return

    let active = true
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return
      if (sessionError) setError(sessionError.message)
      setSession(data.session)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setRecoveringPassword(true)
      setError('')
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError('')
    setNotice('')

    try {
      if (authMode === 'signup') {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
          },
        })
        if (authError) throw authError
        if (data.session) {
          setNotice('Your account is ready.')
        } else {
          setNotice('Check your email to verify your account.')
        }
      } else if (authMode === 'login') {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
        if (authError) throw authError
      } else {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          { redirectTo: window.location.origin },
        )
        if (authError) throw authError
        setNotice('If an account exists for that email, a password reset link is on its way.')
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    if (!supabase) return
    setBusy(true)
    const { error: authError } = await supabase.auth.signOut()
    if (authError) setError(authError.message)
    setBusy(false)
  }

  async function handlePasswordUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError('')
    const { error: authError } = await supabase.auth.updateUser({ password: newPassword })
    if (authError) {
      setError(authError.message)
    } else {
      setRecoveringPassword(false)
      setPasswordUpdated(true)
      setNewPassword('')
    }
    setBusy(false)
  }

  if (!isSupabaseConfigured) {
    return (
      <main className="setup-screen">
        <div className="setup-card">
          <div className="brand-lockup">
            <TropasMark />
            <span className="brand-name">tropas</span>
          </div>
          <p className="eyebrow">ONE QUICK SETUP</p>
          <h1>Connect your project.</h1>
          <p className="setup-copy">
            Add your Supabase URL and publishable key to <code>.env.local</code>.
            Follow the README for steps.
          </p>
          <div className="setup-note">
            <span className="setup-note-icon" aria-hidden="true">✦</span>
            <span>No payment details are needed for this phase.</span>
          </div>
        </div>
      </main>
    )
  }

  if (session && recoveringPassword) {
    return (
      <main className="setup-screen">
        <section className="setup-card" aria-labelledby="password-title">
          <div className="brand-lockup">
            <TropasMark />
            <span className="brand-name">tropas</span>
          </div>
          <p className="eyebrow">ACCOUNT HELP</p>
          <h1 id="password-title">Choose a new password.</h1>
          <p className="setup-copy">Use at least 8 characters.</p>
          <form onSubmit={handlePasswordUpdate} className="auth-form">
            <label htmlFor="new-password">New password</label>
            <div className="input-wrap">
              <span className="input-icon" aria-hidden="true">⌑</span>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </div>
            {error && <p className="form-message form-error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={busy}>
              <span>{busy ? 'Saving…' : 'Save new password'}</span>
              <span className="button-arrow" aria-hidden="true">↗</span>
            </button>
          </form>
        </section>
      </main>
    )
  }

  if (session) {
    return (
      <ChatApp
        session={session}
        theme={theme}
        passwordUpdated={passwordUpdated}
        signOutBusy={busy}
        onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        onSignOut={signOut}
      />
    )
  }

  const isLogin = authMode === 'login'
  const isSignup = authMode === 'signup'

  return (
    <main className="auth-page">
      <aside className="story-panel">
        <a className="brand-lockup story-brand" href="/" aria-label="Tropas home">
          <TropasMark />
          <span className="brand-name">tropas</span>
        </a>
        <div className="story-copy">
          <p className="eyebrow">THE GROUP CHAT IS ALIVE</p>
          <h1>Much chat.<br /><em>Very online.</em></h1>
        </div>
        <figure className="story-meme-card">
          <figcaption className="story-meme-top">WHEN THE GROUP CHAT WAKES UP</figcaption>
          <img src="/lego-doge-meme.jpg" alt="A real LEGO Doge meme photo by Ochre Jelly." />
          <figcaption className="story-meme-bottom">WOW. MUCH CHAT. VERY ONLINE.</figcaption>
        </figure>
        <a
          className="meme-credit"
          href="https://www.flickr.com/photos/14691188@N02/21527966829"
          target="_blank"
          rel="noreferrer"
        >
          Photo: Ochre Jelly · Public Domain Mark 1.0
        </a>
      </aside>

      <section className="form-panel">
        <div className="mobile-brand">
          <a className="brand-lockup" href="/" aria-label="Tropas home">
            <TropasMark small />
            <span className="brand-name">tropas</span>
          </a>
          <button
            className="icon-button theme-toggle"
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          >
            {theme === 'light' ? '☾' : '☀'}
          </button>
        </div>
        <div className="form-wrap">
          <div className="form-heading">
            <p className="eyebrow">{isLogin ? 'WELCOME BACK' : isSignup ? 'GET STARTED' : 'ACCOUNT HELP'}</p>
            <h2>{isLogin ? 'Sign in.' : isSignup ? 'Create account.' : 'Reset password.'}</h2>
            <p>
              {isLogin
                ? 'Pick up where you left off.'
                : isSignup
                  ? 'Join your crew on Tropas.'
                  : 'We’ll email you a reset link.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="auth-form">
            <label htmlFor="email">Email address</label>
            <div className="input-wrap">
              <span className="input-icon" aria-hidden="true">✉</span>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>

            {authMode !== 'reset' && (
              <>
                <div className="password-label">
                  <label htmlFor="password">Password</label>
                  {isLogin && (
                    <button className="text-button" type="button" onClick={() => {
                      setAuthMode('reset')
                      setError('')
                      setNotice('')
                    }}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="input-wrap">
                  <span className="input-icon" aria-hidden="true">⌑</span>
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isSignup ? 'new-password' : 'current-password'}
                    placeholder="At least 8 characters"
                    minLength={8}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                  <button
                    className="show-password"
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </>
            )}

            {error && <p className="form-message form-error" role="alert">{error}</p>}
            {notice && <p className="form-message form-success" role="status">{notice}</p>}

            <button className="primary-button" type="submit" disabled={busy}>
              <span>{busy ? 'One moment…' : isLogin ? 'Sign in' : isSignup ? 'Create my account' : 'Send reset link'}</span>
              <span className="button-arrow" aria-hidden="true">↗</span>
            </button>
          </form>

          <div className="form-switch">
            {authMode === 'reset' ? (
              <button className="text-button" type="button" onClick={() => {
                setAuthMode('login')
                setError('')
                setNotice('')
              }}>
                ← Back to sign in
              </button>
            ) : (
              <>
                <span>{isLogin ? 'New to Tropas?' : 'Already have an account?'}</span>
                <button className="text-button" type="button" onClick={() => {
                  setAuthMode(isLogin ? 'signup' : 'login')
                  setError('')
                  setNotice('')
                }}>
                  {isLogin ? 'Create an account' : 'Sign in'}
                </button>
              </>
            )}
          </div>
          <p className="form-terms">
            Be kind. Keep your account secure.
          </p>
        </div>
        <footer className="form-footer">
          <span>Your crew, in one place.</span>
        </footer>
      </section>
    </main>
  )
}

export default App
