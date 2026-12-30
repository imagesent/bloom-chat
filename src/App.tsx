import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'

type AuthMode = 'login' | 'signup' | 'reset'

function BloomMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`bloom-mark${small ? ' bloom-mark-small' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 40 40" fill="none">
        <path d="M20 20c-9-1-12-7-8-11 4-4 10-1 8 11Z" fill="currentColor" />
        <path d="M20 20c1-9 7-12 11-8 4 4 1 10-11 8Z" fill="currentColor" opacity=".8" />
        <path d="M20 20c9 1 12 7 8 11-4 4-10 1-8-11Z" fill="currentColor" opacity=".65" />
        <path d="M20 20c-1 9-7 12-11 8-4-4-1-10 11-8Z" fill="currentColor" opacity=".88" />
        <circle cx="20" cy="20" r="3.1" fill="#fffaf4" />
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
      return window.localStorage.getItem('bloom-theme') === 'dark' ? 'dark' : 'light'
    } catch (storageError) {
      console.warn('Bloom could not read the saved theme preference:', storageError)
      return 'light'
    }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem('bloom-theme', theme)
    } catch (storageError) {
      console.warn('Bloom could not save the theme preference:', storageError)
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
        })
        if (authError) throw authError
        if (data.session) {
          setNotice('Your account is ready. Welcome to Bloom!')
        } else {
          setNotice('Check your inbox to verify your email, then come back to sign in.')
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
            <BloomMark />
            <span className="brand-name">bloom</span>
          </div>
          <p className="eyebrow">YOUR LITTLE CORNER OF THE INTERNET</p>
          <h1>One tiny setup<br />before the good stuff.</h1>
          <p className="setup-copy">
            Bloom needs your free Supabase project keys to turn on secure accounts.
            Follow the setup steps in the README, then add them to <code>.env.local</code>.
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
            <BloomMark />
            <span className="brand-name">bloom</span>
          </div>
          <p className="eyebrow">ACCOUNT HELP</p>
          <h1 id="password-title">Choose a new password.</h1>
          <p className="setup-copy">Make it at least 8 characters. You can sign in with it right away.</p>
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
      <main className="welcome-screen">
        <header className="topbar">
          <a className="brand-lockup" href="/" aria-label="Bloom home">
            <BloomMark small />
            <span className="brand-name">bloom</span>
          </a>
          <button
            className="icon-button theme-toggle"
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
          >
            {theme === 'light' ? '☾' : '☀'}
          </button>
        </header>
        <section className="welcome-card" aria-labelledby="welcome-title">
          <div className="welcome-orbit orbit-one" />
          <div className="welcome-orbit orbit-two" />
          <div className="welcome-flower"><BloomMark /></div>
          <p className="eyebrow">A LITTLE SPACE, JUST FOR YOU</p>
          <h1 id="welcome-title">You made it.<br /><span>Let’s make this ours.</span></h1>
          <p className="welcome-copy">
            Signed in as <strong>{session.user.email}</strong>. Your cozy corner is ready
            for the people and moments you care about.
          </p>
          {passwordUpdated && (
            <p className="form-message form-success" role="status">Your password has been updated.</p>
          )}
          <div className="welcome-status">
            <span className="status-dot" />
            Your account is connected securely
          </div>
          {error && <p className="form-message form-error" role="alert">{error}</p>}
          <button className="secondary-button signout-button" onClick={signOut} disabled={busy}>
            {busy ? 'Signing out…' : 'Sign out'}
            <span aria-hidden="true">↗</span>
          </button>
        </section>
        <footer className="page-footer">Made for the little moments that matter <span>✿</span></footer>
      </main>
    )
  }

  const isLogin = authMode === 'login'
  const isSignup = authMode === 'signup'

  return (
    <main className="auth-page">
      <aside className="story-panel">
        <div className="story-glow story-glow-one" />
        <div className="story-glow story-glow-two" />
        <a className="brand-lockup story-brand" href="/" aria-label="Bloom home">
          <BloomMark />
          <span className="brand-name">bloom</span>
        </a>
        <div className="story-copy">
          <p className="eyebrow">LITTLE MOMENTS, CLOSER</p>
          <h1>Good things<br />grow <em>together.</em></h1>
          <p>A soft place to share your day, find your people, and feel a little closer — wherever life takes you.</p>
        </div>
        <div className="story-bottom">
          <div className="avatar-stack" aria-hidden="true">
            <span>J</span><span>M</span><span>A</span><span>✿</span>
          </div>
          <span>Your people are just around the corner.</span>
        </div>
        <div className="story-decoration decoration-one" aria-hidden="true">✿</div>
        <div className="story-decoration decoration-two" aria-hidden="true">✧</div>
      </aside>

      <section className="form-panel">
        <div className="mobile-brand">
          <a className="brand-lockup" href="/" aria-label="Bloom home">
            <BloomMark small />
            <span className="brand-name">bloom</span>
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
            <p className="eyebrow">{isLogin ? 'WELCOME BACK' : isSignup ? 'YOUR NEXT CHAPTER' : 'ACCOUNT HELP'}</p>
            <h2>{isLogin ? 'Come on in.' : isSignup ? 'Let’s get growing.' : 'A fresh start.'}</h2>
            <p>
              {isLogin
                ? 'Your people have been saving you a spot.'
                : isSignup
                  ? 'Create your account — it only takes a moment.'
                  : 'We’ll send you a link to reset your password.'}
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
                <span>{isLogin ? 'New around here?' : 'Already have a Bloom account?'}</span>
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
            By continuing, you agree to keep this a kind and welcoming space.
          </p>
        </div>
        <footer className="form-footer">
          <span>© 2026 Bloom</span>
          <span>Made with a little sunshine <b>✿</b></span>
        </footer>
      </section>
    </main>
  )
}

export default App
