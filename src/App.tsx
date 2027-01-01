import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import ChatApp from './ChatApp'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import { loadWallpaper, prepareWallpaper, saveWallpaper as persistWallpaper } from './lib/wallpaper'

type AuthMode = 'login' | 'signup' | 'reset'

const inviteCodeFromUrl = new URLSearchParams(window.location.search).get('invite')?.trim() ?? ''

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
  const [wallpaperUrl, setWallpaperUrl] = useState('')
  const [wallpaperError, setWallpaperError] = useState('')
  const wallpaperUrlRef = useRef('')
  const wallpaperRevisionRef = useRef(0)
  const sessionUserIdRef = useRef<string | null>(null)
  sessionUserIdRef.current = session?.user.id ?? null
  const [authMode, setAuthMode] = useState<AuthMode>(inviteCodeFromUrl ? 'signup' : 'login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState(inviteCodeFromUrl)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const savedTheme = window.localStorage.getItem('tropas-theme')
        ?? window.localStorage.getItem('bloom-theme')
      return savedTheme === 'light' ? 'light' : 'dark'
    } catch (storageError) {
      console.warn('Tropas could not read the saved theme preference:', storageError)
      return 'dark'
    }
  })

  function replaceWallpaper(blob: Blob | null) {
    const nextUrl = blob ? URL.createObjectURL(blob) : ''
    if (wallpaperUrlRef.current) URL.revokeObjectURL(wallpaperUrlRef.current)
    wallpaperUrlRef.current = nextUrl
    setWallpaperUrl(nextUrl)
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.setProperty(
      '--user-wallpaper',
      wallpaperUrl ? `url("${wallpaperUrl}")` : 'none',
    )
    try {
      window.localStorage.setItem('tropas-theme', theme)
    } catch (storageError) {
      console.warn('Tropas could not save the theme preference:', storageError)
    }
  }, [theme, wallpaperUrl])

  useEffect(() => {
    let active = true
    const revision = wallpaperRevisionRef.current
    if (!session) {
      replaceWallpaper(null)
      setWallpaperError('')
      return () => { active = false }
    }

    replaceWallpaper(null)
    setWallpaperError('')
    void loadWallpaper(session.user.id).then((wallpaper) => {
      if (active && wallpaperRevisionRef.current === revision) replaceWallpaper(wallpaper)
    }).catch((caught: unknown) => {
      if (active) {
        console.error('Tropas could not load the saved background:', caught)
        setWallpaperError(caught instanceof Error ? caught.message : 'Could not load the saved background.')
      }
    })
    return () => { active = false }
  }, [session?.user.id])

  useEffect(() => () => {
    if (wallpaperUrlRef.current) URL.revokeObjectURL(wallpaperUrlRef.current)
  }, [])

  useEffect(() => {
    if (!inviteCodeFromUrl) return
    const url = new URL(window.location.href)
    url.searchParams.delete('invite')
    window.history.replaceState(window.history.state, '', url.toString())
  }, [])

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
    if (authMode === 'signup' && !inviteCode.trim()) {
      setError('You need a one-time invite link from a Tropas member to join.')
      setNotice('')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')

    try {
      if (authMode === 'signup') {
        const normalizedInviteCode = inviteCode.trim().toLowerCase()
        const { data: inviteIsValid, error: inviteCheckError } = await supabase.rpc('is_signup_invite_valid', {
          p_code: normalizedInviteCode,
        })
        if (inviteCheckError) throw inviteCheckError
        if (inviteIsValid !== true) {
          throw new Error('That invite link is invalid, expired, or already used. Ask a Tropas member for a new one.')
        }
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { invite_code: normalizedInviteCode },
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
      const message = caught instanceof Error ? caught.message : 'Something went wrong. Please try again.'
      setError(authMode === 'signup' && /is_signup_invite_valid|schema cache|database error saving new user/i.test(message)
        ? 'Invite-only signup is not ready on this site yet, or the invite could not be accepted. Check the Supabase invite setup and try again.'
        : message)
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

  async function changeWallpaper(file: File | null) {
    const userId = session?.user.id
    if (!userId) return
    setWallpaperError('')
    try {
      const wallpaper = file ? await prepareWallpaper(file) : null
      await persistWallpaper(userId, wallpaper)
      wallpaperRevisionRef.current += 1
      if (sessionUserIdRef.current === userId) replaceWallpaper(wallpaper)
    } catch (caught) {
      console.error('Tropas could not save the selected background:', caught)
      if (sessionUserIdRef.current === userId) {
        setWallpaperError(caught instanceof Error ? caught.message : 'Could not save the background on this device.')
      }
    }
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
        wallpaperActive={Boolean(wallpaperUrl)}
        wallpaperError={wallpaperError}
        onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        onSignOut={signOut}
        onSaveWallpaper={changeWallpaper}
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
          <p className="eyebrow">MESSAGING FOR YOUR PEOPLE</p>
          <h1>Keep your<br /><em>people close.</em></h1>
          <p>One place for real conversations, group chats, and the things you share.</p>
        </div>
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

            {isSignup && (
              <>
                <label htmlFor="invite-code">Invite code</label>
                <div className="input-wrap">
                  <span className="input-icon" aria-hidden="true">✦</span>
                  <input
                    id="invite-code"
                    type="text"
                    autoCapitalize="none"
                    autoComplete="off"
                    maxLength={64}
                    minLength={64}
                    pattern="[a-fA-F0-9]{64}"
                    spellCheck={false}
                    placeholder="Paste your one-time invite code"
                    value={inviteCode}
                    onChange={(event) => setInviteCode(event.target.value)}
                    required
                  />
                </div>
                <p className="invite-form-note">No open signups—ask a member for a personal invite link.</p>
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
                <span>{isLogin ? 'Have an invite?' : 'Already have an account?'}</span>
                <button className="text-button" type="button" onClick={() => {
                  setAuthMode(isLogin ? 'signup' : 'login')
                  setError('')
                  setNotice('')
                }}>
                  {isLogin ? 'Join with invite' : 'Sign in'}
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
