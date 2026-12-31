import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'

type Theme = 'light' | 'dark'
type View = 'chats' | 'people' | 'profile'
type FriendshipStatus = 'pending' | 'accepted' | 'declined'

type Profile = {
  id: string
  display_name: string
  username: string | null
  avatar_url: string | null
  bio: string
}

type Friendship = {
  id: string
  user_low: string
  user_high: string
  requested_by: string
  status: FriendshipStatus
  created_at: string
}

type Conversation = {
  id: string
  user_low: string
  user_high: string
  updated_at: string
}

type Message = {
  id: string
  conversation_id: string
  sender_id: string
  client_id: string
  body: string
  created_at: string
}

type ChatAppProps = {
  session: Session
  theme: Theme
  passwordUpdated: boolean
  signOutBusy: boolean
  onToggleTheme: () => void
  onSignOut: () => Promise<void>
}

type ProfileDraft = {
  displayName: string
  username: string
  bio: string
}

function getErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = error.message
    const code = 'code' in error ? error.code : undefined
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      (typeof message === 'string' &&
        /friendships|conversations|messages|blocks|send_friend_request|respond_friend_request|cancel_friend_request|remove_friend|block_user|unblock_user|get_or_create_direct_conversation/i.test(message))
    ) {
      return 'Chat setup is not installed yet. Run the new friends-and-chat SQL migration from the README in Supabase, then reload Bloom.'
    }
    if (typeof message === 'string') return message
  }
  return 'Bloom could not complete that action. Check your connection and try again.'
}

function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('') || '✿'
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function formatConversationTime(value: string): string {
  const date = new Date(value)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return formatTime(value)
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function getPeerId(conversation: Conversation, userId: string): string {
  return conversation.user_low === userId ? conversation.user_high : conversation.user_low
}

function Avatar({ name, className = '' }: { name: string; className?: string }) {
  return <span className={`chat-avatar ${className}`} aria-hidden="true">{initials(name)}</span>
}

function ChatApp({
  session,
  theme,
  passwordUpdated,
  signOutBusy,
  onToggleTheme,
  onSignOut,
}: ChatAppProps) {
  const userId = session.user.id
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({
    displayName: '',
    username: '',
    bio: '',
  })
  const [profiles, setProfiles] = useState<Record<string, Profile>>({})
  const [friendships, setFriendships] = useState<Friendship[]>([])
  const [blockedUsers, setBlockedUsers] = useState<string[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [latestMessages, setLatestMessages] = useState<Record<string, Message>>({})
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [view, setView] = useState<View>('chats')
  const [loading, setLoading] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [searchBusy, setSearchBusy] = useState(false)
  const [working, setWorking] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState<Profile[]>([])
  const [searchMessage, setSearchMessage] = useState('')
  const [draftMessage, setDraftMessage] = useState('')
  const [error, setError] = useState('')
  const [messageError, setMessageError] = useState('')
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const pendingMessageRef = useRef<{ body: string; clientId: string } | null>(null)
  const conversationsRef = useRef<Conversation[]>([])

  const loadProfile = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { data, error: profileError } = await supabase
      .from('profiles')
      .select('id,display_name,username,avatar_url,bio')
      .eq('id', userId)
      .maybeSingle()
    if (profileError) throw profileError
    if (!data) throw new Error('Your Bloom profile could not be found. Sign out and sign in again.')
    setProfile(data as Profile)
    setProfileDraft({
      displayName: data.display_name ?? '',
      username: data.username ?? '',
      bio: data.bio ?? '',
    })
  }, [userId])

  const loadSocialData = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const [friendshipResult, conversationResult, blockResult] = await Promise.all([
      supabase
        .from('friendships')
        .select('id,user_low,user_high,requested_by,status,created_at')
        .or(`user_low.eq.${userId},user_high.eq.${userId}`)
        .order('updated_at', { ascending: false }),
      supabase
        .from('conversations')
        .select('id,user_low,user_high,updated_at')
        .order('updated_at', { ascending: false }),
      supabase
        .from('blocks')
        .select('blocked_id')
        .eq('blocker_id', userId),
    ])
    if (friendshipResult.error) throw friendshipResult.error
    if (conversationResult.error) throw conversationResult.error
    if (blockResult.error) throw blockResult.error

    const nextFriendships = (friendshipResult.data ?? []) as Friendship[]
    const nextConversations = (conversationResult.data ?? []) as Conversation[]
    const nextBlockedUsers = (blockResult.data ?? []).map((row) => row.blocked_id)
    setFriendships(nextFriendships)
    conversationsRef.current = nextConversations
    setConversations(nextConversations)
    setBlockedUsers(nextBlockedUsers)

    const peerIds = new Set<string>()
    for (const friendship of nextFriendships) {
      peerIds.add(friendship.user_low === userId ? friendship.user_high : friendship.user_low)
    }
    for (const conversation of nextConversations) peerIds.add(getPeerId(conversation, userId))
    for (const blockedUserId of nextBlockedUsers) peerIds.add(blockedUserId)

    const profileMap: Record<string, Profile> = {}
    if (peerIds.size > 0) {
      const { data: peerProfiles, error: peersError } = await supabase
        .from('profiles')
        .select('id,display_name,username,avatar_url,bio')
        .in('id', [...peerIds])
      if (peersError) throw peersError
      for (const peerProfile of (peerProfiles ?? []) as Profile[]) profileMap[peerProfile.id] = peerProfile
    }
    setProfiles(profileMap)

    const conversationIds = nextConversations.map((conversation) => conversation.id)
    if (conversationIds.length === 0) {
      setLatestMessages({})
      return
    }
    const { data: recentMessages, error: messagesError } = await supabase
      .from('messages')
      .select('id,conversation_id,sender_id,client_id,body,created_at')
      .in('conversation_id', conversationIds)
      .order('created_at', { ascending: false })
      .limit(500)
    if (messagesError) throw messagesError
    const latest: Record<string, Message> = {}
    for (const message of (recentMessages ?? []) as Message[]) {
      if (!latest[message.conversation_id]) latest[message.conversation_id] = message
    }
    setLatestMessages(latest)
  }, [userId])

  const loadWorkspace = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      await loadProfile()
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setLoading(false)
    }
  }, [loadProfile, loadSocialData])

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])

  useEffect(() => {
    const client = supabase
    if (!client || loading || !profile?.username) return
    const channel = client
      .channel(`bloom-space:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => {
        void loadSocialData().catch((caught: unknown) => setError(getErrorMessage(caught)))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        const newMessage = payload.new as Message
        if (!conversationsRef.current.some((conversation) => conversation.id === newMessage.conversation_id)) {
          void loadSocialData().catch((caught: unknown) => setError(getErrorMessage(caught)))
        }
        setLatestMessages((current) => ({ ...current, [newMessage.conversation_id]: newMessage }))
        setConversations((current) => current
          .map((conversation) => conversation.id === newMessage.conversation_id
            ? { ...conversation, updated_at: newMessage.created_at }
            : conversation)
          .sort((left, right) => right.updated_at.localeCompare(left.updated_at)))
        setMessages((current) => {
          if (newMessage.conversation_id !== activeConversationId) return current
          return current.some((message) => message.id === newMessage.id)
            ? current
            : [...current, newMessage]
        })
      })
      .subscribe((status) => setRealtimeStatus(status))

    return () => {
      void client.removeChannel(channel)
    }
  }, [activeConversationId, loadSocialData, loading, profile?.username, userId])

  useEffect(() => {
    const client = supabase
    if (!client || !activeConversationId) {
      setMessages([])
      setLoadingMessages(false)
      setMessageError('')
      return
    }

    let active = true
    setLoadingMessages(true)
    setMessageError('')
    void (async () => {
      try {
        const { data, error: messagesError } = await client
          .from('messages')
          .select('id,conversation_id,sender_id,client_id,body,created_at')
          .eq('conversation_id', activeConversationId)
          .order('created_at', { ascending: true })
          .limit(100)
        if (!active) return
        if (messagesError) {
          setMessageError(getErrorMessage(messagesError))
          return
        }
        setMessages((data ?? []) as Message[])
      } catch (caught) {
        if (active) setMessageError(getErrorMessage(caught))
      } finally {
        if (active) setLoadingMessages(false)
      }
    })()

    return () => {
      active = false
    }
  }, [activeConversationId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, activeConversationId])

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [activeConversationId, conversations],
  )
  const activePeerId = activeConversation ? getPeerId(activeConversation, userId) : null
  const activePeer = activePeerId ? profiles[activePeerId] : null
  const acceptedFriendships = friendships.filter((friendship) => friendship.status === 'accepted')
  const incomingRequests = friendships.filter(
    (friendship) => friendship.status === 'pending' && friendship.requested_by !== userId,
  )
  const outgoingRequests = friendships.filter(
    (friendship) => friendship.status === 'pending' && friendship.requested_by === userId,
  )

  async function searchPeople(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const term = searchText.trim().replace(/^@/, '').toLowerCase()
    if (!/^[a-z0-9_]{3,24}$/.test(term)) {
      setSearchResults([])
      setSearchMessage('Enter at least 3 letters, numbers, or underscores from their username.')
      return
    }
    setSearchBusy(true)
    setSearchMessage('')
    setError('')
    try {
      const { data, error: searchError } = await supabase
        .from('profiles')
        .select('id,display_name,username,avatar_url,bio')
        .ilike('username', `%${term}%`)
        .neq('id', userId)
        .limit(12)
      if (searchError) throw searchError
      setSearchResults((data ?? []) as Profile[])
      if (!data?.length) setSearchMessage('No Bloom members found with that username yet.')
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setSearchBusy(false)
    }
  }

  async function sendFriendRequest(targetId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: requestError } = await supabase.rpc('send_friend_request', {
        target_user_id: targetId,
      })
      if (requestError) throw requestError
      setSearchMessage('Friend request sent.')
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function respondToFriendRequest(requestId: string, accept: boolean) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: responseError } = await supabase.rpc('respond_friend_request', {
        request_id: requestId,
        accept_request: accept,
      })
      if (responseError) throw responseError
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function cancelFriendRequest(requestId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: cancelError } = await supabase.rpc('cancel_friend_request', {
        request_id: requestId,
      })
      if (cancelError) throw cancelError
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function removeFriend(friendshipId: string, peerId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: removeError } = await supabase.rpc('remove_friend', {
        request_id: friendshipId,
      })
      if (removeError) throw removeError
      if (activePeerId === peerId) setActiveConversationId(null)
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function blockUser(targetId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: blockError } = await supabase.rpc('block_user', { target_user_id: targetId })
      if (blockError) throw blockError
      if (activePeerId === targetId) setActiveConversationId(null)
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function unblockUser(targetId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { error: unblockError } = await supabase.rpc('unblock_user', { target_user_id: targetId })
      if (unblockError) throw unblockError
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function openConversation(targetId: string) {
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { data, error: conversationError } = await supabase.rpc(
        'get_or_create_direct_conversation',
        { target_user_id: targetId },
      )
      if (conversationError) throw conversationError
      if (!data) throw new Error('Bloom could not open this conversation. Please try again.')
      const conversationId = data as string
      await loadSocialData()
      setActiveConversationId(conversationId)
      setView('chats')
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !activeConversationId) return
    const body = draftMessage.trim()
    if (!body) return
    const pendingMessage = pendingMessageRef.current
    const clientMessageId = pendingMessage?.body === body
      ? pendingMessage.clientId
      : crypto.randomUUID()
    pendingMessageRef.current = { body, clientId: clientMessageId }
    setWorking(true)
    setError('')
    try {
      const { data, error: sendError } = await supabase.rpc('send_message', {
        target_conversation_id: activeConversationId,
        message_body: body,
        client_message_id: clientMessageId,
      })
      if (sendError) throw sendError
      const sentMessage = Array.isArray(data) ? data[0] as Message | undefined : undefined
      if (!sentMessage) throw new Error('Bloom did not confirm that message. Try sending it again.')
      setMessages((current) => current.some((message) => message.id === sentMessage.id)
        ? current
        : [...current, sentMessage])
      setLatestMessages((current) => ({ ...current, [sentMessage.conversation_id]: sentMessage }))
      setConversations((current) => current
        .map((conversation) => conversation.id === sentMessage.conversation_id
          ? { ...conversation, updated_at: sentMessage.created_at }
          : conversation)
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at)))
      if (pendingMessageRef.current?.clientId === clientMessageId) pendingMessageRef.current = null
      setDraftMessage('')
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const displayName = profileDraft.displayName.trim()
    const username = profileDraft.username.trim().replace(/^@/, '').toLowerCase()
    const bio = profileDraft.bio.trim()
    if (!displayName || displayName.length > 80) {
      setError('Your display name must be between 1 and 80 characters.')
      return
    }
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      setError('Usernames must be 3–24 letters, numbers, or underscores.')
      return
    }
    if (bio.length > 240) {
      setError('Your bio can be up to 240 characters.')
      return
    }
    setSavingProfile(true)
    setError('')
    try {
      const { data, error: profileError } = await supabase
        .from('profiles')
        .update({ display_name: displayName, username, bio })
        .eq('id', userId)
        .select('id,display_name,username,avatar_url,bio')
        .single()
      if (profileError) throw profileError
      setProfile(data as Profile)
      setProfileDraft({ displayName, username, bio })
      setView('chats')
    } catch (caught) {
      const message = getErrorMessage(caught)
      setError(/duplicate|unique/i.test(message)
        ? 'That username is already taken. Try another one.'
        : message)
    } finally {
      setSavingProfile(false)
    }
  }

  function relationshipFor(profileId: string): Friendship | undefined {
    return friendships.find((friendship) =>
      friendship.user_low === profileId || friendship.user_high === profileId)
  }

  function friendRequestActions(friendship: Friendship) {
    if (friendship.status === 'accepted') {
      const peerId = friendship.user_low === userId ? friendship.user_high : friendship.user_low
      return (
        <>
          <button className="people-primary" type="button" onClick={() => void openConversation(peerId)} disabled={working}>
            Message
          </button>
          <button className="people-quiet" type="button" onClick={() => void removeFriend(friendship.id, peerId)} disabled={working}>
            Unfriend
          </button>
          <button className="people-quiet" type="button" onClick={() => void blockUser(peerId)} disabled={working}>
            Block
          </button>
        </>
      )
    }
    if (friendship.status === 'pending' && friendship.requested_by !== userId) {
      return (
        <>
          <button className="people-primary" type="button" onClick={() => void respondToFriendRequest(friendship.id, true)} disabled={working}>
            Accept
          </button>
          <button className="people-quiet" type="button" onClick={() => void respondToFriendRequest(friendship.id, false)} disabled={working}>
            Decline
          </button>
        </>
      )
    }
    if (friendship.status === 'pending') {
      return (
        <>
          <span className="people-state">Request sent</span>
          <button className="people-quiet" type="button" onClick={() => void cancelFriendRequest(friendship.id)} disabled={working}>
            Cancel
          </button>
        </>
      )
    }
    return null
  }

  function profileCard(person: Profile, subtitle?: string) {
    const friendship = relationshipFor(person.id)
    const isBlocked = blockedUsers.includes(person.id)
    return (
      <article className="person-card" key={person.id}>
        <Avatar name={person.display_name || person.username || ''} />
        <div className="person-info">
          <strong>{person.display_name || person.username}</strong>
          <span>@{person.username}</span>
          {subtitle && <small>{subtitle}</small>}
          {person.bio && <p>{person.bio}</p>}
        </div>
        <div className="people-actions">
          {isBlocked ? (
            <button className="people-quiet" type="button" onClick={() => void unblockUser(person.id)} disabled={working}>
              Unblock
            </button>
          ) : friendship && friendship.status !== 'declined' ? friendRequestActions(friendship) : (
            <button className="people-primary" type="button" onClick={() => void sendFriendRequest(person.id)} disabled={working}>
              Add friend
            </button>
          )}
        </div>
      </article>
    )
  }

  if (loading) {
    return (
      <main className="chat-loading">
        <div className="chat-loading-mark">✿</div>
        <p>Opening your Bloom space…</p>
        <div className="chat-loading-bar" />
      </main>
    )
  }

  if (!profile?.username) {
    return (
      <main className="profile-setup-page">
        <section className="profile-setup-card">
          <div className="welcome-flower"><span aria-hidden="true">✿</span></div>
          <p className="eyebrow">LET’S MAKE THIS OURS</p>
          <h1>Choose your Bloom name.</h1>
          <p className="setup-copy">Your username helps friends find you. Your email stays private.</p>
          {passwordUpdated && <p className="form-message form-success" role="status">Your password has been updated.</p>}
          {error && <p className="form-message form-error" role="alert">{error}</p>}
          <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
            <label htmlFor="profile-display-name">Display name</label>
            <input
              id="profile-display-name"
              maxLength={80}
              value={profileDraft.displayName}
              onChange={(event) => setProfileDraft((draft) => ({ ...draft, displayName: event.target.value }))}
              required
            />
            <label htmlFor="profile-username">Username</label>
            <div className="username-input"><span>@</span><input
              id="profile-username"
              autoCapitalize="none"
              autoComplete="username"
              maxLength={24}
              minLength={3}
              value={profileDraft.username}
              onChange={(event) => setProfileDraft((draft) => ({ ...draft, username: event.target.value.toLowerCase() }))}
              required
            /></div>
            <label htmlFor="profile-bio">A little about you <span>Optional</span></label>
            <textarea
              id="profile-bio"
              maxLength={240}
              rows={3}
              value={profileDraft.bio}
              onChange={(event) => setProfileDraft((draft) => ({ ...draft, bio: event.target.value }))}
              placeholder="The little things you love…"
            />
            <button className="primary-button" type="submit" disabled={savingProfile}>
              <span>{savingProfile ? 'Saving your profile…' : 'Save and open Bloom'}</span><span aria-hidden="true">↗</span>
            </button>
          </form>
          <button className="setup-signout" type="button" onClick={() => void onSignOut()} disabled={signOutBusy}>
            Sign out
          </button>
        </section>
      </main>
    )
  }

  return (
    <main className="chat-app">
      <header className="chat-topbar">
        <a className="brand-lockup chat-brand" href="/" aria-label="Bloom home">
          <span className="bloom-mark bloom-mark-small" aria-hidden="true">✿</span>
          <span className="brand-name">bloom</span>
        </a>
        <nav className="chat-nav" aria-label="Main navigation">
          <button className={view === 'chats' ? 'active' : ''} type="button" onClick={() => setView('chats')}>
            Chats <span className="nav-count">{conversations.length || ''}</span>
          </button>
          <button className={view === 'people' ? 'active' : ''} type="button" onClick={() => setView('people')}>
            People {incomingRequests.length > 0 && <span className="nav-count">{incomingRequests.length}</span>}
          </button>
          <button className={view === 'profile' ? 'active' : ''} type="button" onClick={() => setView('profile')}>
            Profile
          </button>
        </nav>
        <div className="chat-account">
          <span className={`realtime-indicator ${realtimeStatus === 'SUBSCRIBED' ? 'is-live' : ''}`} title={realtimeStatus === 'SUBSCRIBED' ? 'Realtime connected' : 'Connecting to realtime'}>
            <span />{realtimeStatus === 'SUBSCRIBED' ? 'Live' : 'Connecting'}
          </span>
          <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="account-chip" type="button" onClick={() => setView('profile')} aria-label="Open your profile">
            <Avatar name={profile.display_name || profile.username} />
            <span>@{profile.username}</span>
          </button>
          <button className="signout-link" type="button" onClick={() => void onSignOut()} disabled={signOutBusy}>
            {signOutBusy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </header>

      <div className={`chat-workspace ${view !== 'chats' ? 'chat-workspace-single' : ''} ${view === 'chats' && activeConversation ? 'chat-workspace-open' : ''} ${view === 'chats' && !activeConversation ? 'chat-workspace-list' : ''}`}>
        {view === 'chats' && (
          <aside className={`conversation-list ${activeConversation ? 'conversation-list-mobile-hidden' : ''}`} aria-label="Your chats">
            <div className="conversation-list-heading">
              <div>
                <p className="eyebrow">YOUR LITTLE CORNER</p>
                <h1>Messages</h1>
              </div>
              <button className="new-chat-button" type="button" onClick={() => setView('people')} aria-label="Find a friend to chat with">＋</button>
            </div>
            {error && <p className="chat-alert" role="alert">{error}</p>}
            {passwordUpdated && <p className="form-message form-success" role="status">Your password has been updated.</p>}
            {conversations.length === 0 ? (
              <div className="conversation-empty">
                <span aria-hidden="true">✿</span>
                <strong>Your chats will bloom here.</strong>
                <p>Add a friend, then start your first conversation.</p>
                <button className="people-primary" type="button" onClick={() => setView('people')}>Find people</button>
              </div>
            ) : (
              <div className="conversation-items">
                {conversations.map((conversation) => {
                  const peerId = getPeerId(conversation, userId)
                  const peer = profiles[peerId]
                  const lastMessage = latestMessages[conversation.id]
                  const name = peer?.display_name || peer?.username || 'Bloom friend'
                  return (
                    <button
                      className={`conversation-item ${activeConversationId === conversation.id ? 'selected' : ''}`}
                      key={conversation.id}
                      type="button"
                      onClick={() => setActiveConversationId(conversation.id)}
                    >
                      <Avatar name={name} />
                      <span className="conversation-item-copy">
                        <span className="conversation-item-top"><strong>{name}</strong><time>{lastMessage ? formatConversationTime(lastMessage.created_at) : ''}</time></span>
                        <span className="conversation-preview">{lastMessage?.body ?? `@${peer?.username ?? 'friend'}`}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </aside>
        )}

        <section className="chat-main">
          {view === 'chats' && activeConversation && activePeer && (
            <>
              <header className="conversation-header">
                <button className="mobile-back" type="button" onClick={() => setActiveConversationId(null)} aria-label="Back to chats">←</button>
                <Avatar name={activePeer.display_name || activePeer.username || 'Bloom friend'} />
                <div><h2>{activePeer.display_name || activePeer.username || 'Bloom friend'}</h2><p>{activePeer.username ? `@${activePeer.username}` : ''}</p></div>
                <span className="conversation-header-note">A little space for you two</span>
              </header>
              <div className="message-scroll" aria-live="polite">
                {loadingMessages ? (
                  <div className="message-empty"><span className="loading-pulse" /> Loading your conversation…</div>
                ) : messageError ? (
                  <p className="chat-alert" role="alert">{messageError}</p>
                ) : messages.length === 0 ? (
                  <div className="message-empty">
                    <span aria-hidden="true">✧</span>
                    <strong>This is your little corner.</strong>
                    <p>Send a hello to start the conversation.</p>
                  </div>
                ) : (
                  messages.map((message) => (
                    <article className={`message-row ${message.sender_id === userId ? 'message-own' : ''}`} key={message.id}>
                      {message.sender_id !== userId && <Avatar name={activePeer.display_name || activePeer.username || 'Bloom friend'} className="message-avatar" />}
                      <div className="message-bubble">
                        <p>{message.body}</p>
                        <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                      </div>
                    </article>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
              {error && <p className="chat-inline-error" role="alert">{error}</p>}
              <form className="message-composer" onSubmit={(event) => void sendMessage(event)}>
                <textarea
                  aria-label="Write a message"
                  placeholder={`Write to ${activePeer.display_name || activePeer.username || 'your friend'}…`}
                  value={draftMessage}
                  maxLength={4000}
                  rows={1}
                  onChange={(event) => setDraftMessage(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <span className="composer-hint">Enter to send · Shift + Enter for a new line</span>
                <button type="submit" disabled={working || !draftMessage.trim()} aria-label="Send message">↗</button>
              </form>
            </>
          )}

          {view === 'chats' && !activeConversation && (
            <div className="chat-welcome">
              <div className="welcome-flower"><span aria-hidden="true">✿</span></div>
              <p className="eyebrow">LITTLE MOMENTS, CLOSER</p>
              <h2>Good things grow<br /><span>when shared.</span></h2>
              <p>Choose a conversation or find your people to start a new one.</p>
              <button className="people-primary" type="button" onClick={() => setView('people')}>Find a friend</button>
            </div>
          )}

          {view === 'people' && (
            <section className="people-view">
              <div className="people-heading">
                <p className="eyebrow">YOUR PEOPLE</p>
                <h1>Find your friends.</h1>
                <p>Search by Bloom username. Email addresses stay private.</p>
              </div>
              {error && <p className="chat-alert" role="alert">{error}</p>}
              <form className="people-search" onSubmit={(event) => void searchPeople(event)}>
                <label className="sr-only" htmlFor="people-search">Search usernames</label>
                <span aria-hidden="true">@</span>
                <input
                  id="people-search"
                  autoCapitalize="none"
                  placeholder="Search a username"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                />
                <button className="people-primary" type="submit" disabled={searchBusy}>{searchBusy ? 'Searching…' : 'Search'}</button>
              </form>
              {searchMessage && <p className="people-note" role="status">{searchMessage}</p>}
              {searchResults.length > 0 && (
                <div className="people-section">
                  <h2>Search results</h2>
                  {searchResults.map((person) => profileCard(person))}
                </div>
              )}
              {incomingRequests.length > 0 && (
                <div className="people-section">
                  <h2>Friend requests <span>{incomingRequests.length}</span></h2>
                  {incomingRequests.map((friendship) => {
                    const peerId = friendship.user_low === userId ? friendship.user_high : friendship.user_low
                    const person = profiles[peerId]
                    return person ? profileCard(person, 'Wants to connect') : null
                  })}
                </div>
              )}
              {outgoingRequests.length > 0 && (
                <div className="people-section">
                  <h2>Sent requests</h2>
                  {outgoingRequests.map((friendship) => {
                    const peerId = friendship.user_low === userId ? friendship.user_high : friendship.user_low
                    const person = profiles[peerId]
                    return person ? profileCard(person, 'Waiting for a reply') : null
                  })}
                </div>
              )}
              {blockedUsers.length > 0 && (
                <div className="people-section">
                  <h2>Blocked people <span>{blockedUsers.length}</span></h2>
                  {blockedUsers.map((blockedUserId) => {
                    const person = profiles[blockedUserId]
                    return person ? profileCard(person, 'Blocked') : null
                  })}
                </div>
              )}
              {acceptedFriendships.length > 0 && (
                <div className="people-section">
                  <h2>Your friends <span>{acceptedFriendships.length}</span></h2>
                  {acceptedFriendships.map((friendship) => {
                    const peerId = friendship.user_low === userId ? friendship.user_high : friendship.user_low
                    const person = profiles[peerId]
                    return person ? profileCard(person) : null
                  })}
                </div>
              )}
              {searchResults.length === 0 && incomingRequests.length === 0 && outgoingRequests.length === 0 && blockedUsers.length === 0 && acceptedFriendships.length === 0 && (
                <div className="people-empty"><span aria-hidden="true">♡</span><strong>Your people are one username away.</strong><p>Search for a friend’s Bloom username to send a request.</p></div>
              )}
            </section>
          )}

          {view === 'profile' && (
            <section className="people-view profile-view">
              <div className="people-heading">
                <p className="eyebrow">YOUR BLOOM PROFILE</p>
                <h1>A little about you.</h1>
                <p>Your username is how friends can find you. Your email is never shown in search.</p>
              </div>
              {error && <p className="chat-alert" role="alert">{error}</p>}
              <form className="profile-form profile-form-panel" onSubmit={(event) => void saveProfile(event)}>
                <label htmlFor="edit-display-name">Display name</label>
                <input
                  id="edit-display-name"
                  maxLength={80}
                  value={profileDraft.displayName}
                  onChange={(event) => setProfileDraft((draft) => ({ ...draft, displayName: event.target.value }))}
                  required
                />
                <label htmlFor="edit-username">Username</label>
                <div className="username-input"><span>@</span><input
                  id="edit-username"
                  autoCapitalize="none"
                  autoComplete="username"
                  maxLength={24}
                  minLength={3}
                  value={profileDraft.username}
                  onChange={(event) => setProfileDraft((draft) => ({ ...draft, username: event.target.value.toLowerCase() }))}
                  required
                /></div>
                <label htmlFor="edit-bio">Bio <span>Optional</span></label>
                <textarea
                  id="edit-bio"
                  maxLength={240}
                  rows={4}
                  value={profileDraft.bio}
                  onChange={(event) => setProfileDraft((draft) => ({ ...draft, bio: event.target.value }))}
                  placeholder="The little things you love…"
                />
                <button className="people-primary" type="submit" disabled={savingProfile}>
                  {savingProfile ? 'Saving…' : 'Save profile'}
                </button>
              </form>
              <div className="profile-security">
                <span className="status-dot" />
                Signed in as <strong>{session.user.email}</strong>
              </div>
            </section>
          )}
        </section>
      </div>
      <footer className="chat-footer">Made for the little moments that matter <span>✿</span></footer>
    </main>
  )
}

export default ChatApp
