import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import TropasMark from './TropasMark'
import { supabase } from './lib/supabase'

type Theme = 'light' | 'dark'
type View = 'chats' | 'people' | 'profile'
type FriendshipStatus = 'pending' | 'accepted' | 'declined'
type MessageType = 'text' | 'image' | 'video' | 'file'

type Profile = {
  id: string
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

type InviteRecord = {
  id: string
  created_at: string
  expires_at: string
  redeemed_at: string | null
}

type StorageUsage = {
  used_bytes: number
  quota_bytes: number
  object_count: number
}

type Conversation = {
  id: string
  user_low: string | null
  user_high: string | null
  conversation_type: 'direct' | 'group'
  name: string | null
  updated_at: string
}

type Message = {
  id: string
  conversation_id: string
  sender_id: string
  client_id: string
  body: string | null
  created_at: string
  message_type: MessageType
  media_path: string | null
  media_mime_type: string | null
  media_name: string | null
  media_size: number | null
}

type ChatAppProps = {
  session: Session
  theme: Theme
  passwordUpdated: boolean
  signOutBusy: boolean
  wallpaperActive: boolean
  wallpaperError: string
  onToggleTheme: () => void
  onSignOut: () => Promise<void>
  onSaveWallpaper: (file: File | null) => Promise<void>
}

type ProfileDraft = {
  username: string
  bio: string
}

const MAX_MEDIA_BYTES = 25 * 1024 * 1024
const MAX_AVATAR_BYTES = 5 * 1024 * 1024
const MESSAGE_PAGE_SIZE = 50

const allowedMediaTypes = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/webm', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/wav',
  'application/pdf', 'text/plain',
])

function getErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = error.message
    const code = 'code' in error ? error.code : undefined
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      (typeof message === 'string' &&
        /friendships|conversations|conversation_members|messages|blocks|invites|get_project_storage_usage|is_signup_invite_valid|create_invite|revoke_invite|send_friend_request|respond_friend_request|cancel_friend_request|remove_friend|block_user|unblock_user|get_or_create_direct_conversation|create_group_conversation|chat-media|avatars|bucket not found/i.test(message))
    ) {
      return 'Chat setup is not installed yet. Follow the Supabase steps in the README, then reload Tropas.'
    }
    if (typeof message === 'string') return message
  }
  return 'That did not work. Check your connection and try again.'
}

function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  return words.slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('') || 'T'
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unitIndex = -1
  do {
    value /= 1024
    unitIndex += 1
  } while (value >= 1024 && unitIndex < units.length - 1)
  return `${value.toFixed(1)} ${units[unitIndex]}`
}

function getPeerId(conversation: Conversation, userId: string): string {
  if (conversation.conversation_type !== 'direct' || !conversation.user_low || !conversation.user_high) {
    return ''
  }
  return conversation.user_low === userId ? conversation.user_high : conversation.user_low
}

function Avatar({ name, url, className = '' }: { name: string; url?: string; className?: string }) {
  const [failedUrl, setFailedUrl] = useState('')

  useEffect(() => {
    setFailedUrl('')
  }, [url])

  return (
    <span className={`chat-avatar ${className}`} aria-hidden="true">
      {url && failedUrl !== url
        ? <img src={url} alt="" onError={() => setFailedUrl(url)} />
        : initials(name)}
    </span>
  )
}

async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('This browser could not prepare the image for upload.')
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const compressed = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82))
  if (!compressed) throw new Error('This browser could not compress the image.')
  if (compressed.size >= file.size) return file
  const extension = compressed.type.split('/')[1] || 'webp'
  const compressedName = `${file.name.replace(/\.[^.]+$/, '') || 'image'}.${extension}`
  return new File([compressed], compressedName, { type: compressed.type, lastModified: Date.now() })
}

function MessageMedia({ message }: { message: Message }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)

  useEffect(() => {
    if (!supabase || !message.media_path) return
    let active = true
    void supabase.storage.from('chat-media').createSignedUrl(message.media_path, 3600)
      .then(({ data, error: signedUrlError }) => {
        if (!active) return
        if (signedUrlError) {
          setError(signedUrlError.message)
          return
        }
        setUrl(data.signedUrl)
      })
      .catch((caught: unknown) => {
        if (active) setError(getErrorMessage(caught))
      })
    return () => { active = false }
  }, [message.media_path, refreshVersion])

  if (error) {
    return (
      <div className="media-error" role="alert">
        <span>Could not load attachment: {error}</span>
        <button
          className="media-retry"
          type="button"
          onClick={() => {
            setError('')
            setUrl('')
            setRefreshVersion((version) => version + 1)
          }}
        >
          Refresh link
        </button>
      </div>
    )
  }
  if (!url) return <span className="media-loading">Loading attachment…</span>
  if (message.message_type === 'image') {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img
          className="message-image"
          src={url}
          alt={message.media_name ?? 'Image attachment'}
          loading="lazy"
          onError={() => setError('The private image link expired or the file is unavailable.')}
        />
      </a>
    )
  }
  if (message.message_type === 'video') {
    return (
      <video
        className="message-video"
        src={url}
        controls
        preload="metadata"
        onError={() => setError('The private video link expired or the file is unavailable.')}
      />
    )
  }
  if (message.media_mime_type?.startsWith('audio/')) {
    return (
      <audio
        className="message-audio"
        src={url}
        controls
        preload="metadata"
        onError={() => setError('The private audio link expired or the file is unavailable.')}
      />
    )
  }
  return <a className="message-file" href={url} target="_blank" rel="noreferrer">{message.media_name ?? 'Download attachment'}</a>
}

function ChatApp({
  session,
  theme,
  passwordUpdated,
  signOutBusy,
  wallpaperActive,
  wallpaperError,
  onToggleTheme,
  onSignOut,
  onSaveWallpaper,
}: ChatAppProps) {
  const userId = session.user.id
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({
    username: '',
    bio: '',
  })
  const [profiles, setProfiles] = useState<Record<string, Profile>>({})
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({})
  const [membersByConversation, setMembersByConversation] = useState<Record<string, string[]>>({})
  const [friendships, setFriendships] = useState<Friendship[]>([])
  const [blockedUsers, setBlockedUsers] = useState<string[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [latestMessages, setLatestMessages] = useState<Record<string, Message>>({})
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [hasOlderMessages, setHasOlderMessages] = useState(false)
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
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
  const [groupName, setGroupName] = useState('')
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([])
  const [groupFormOpen, setGroupFormOpen] = useState(false)
  const [uploadingMedia, setUploadingMedia] = useState(false)
  const [savingWallpaper, setSavingWallpaper] = useState(false)
  const [inviteRecords, setInviteRecords] = useState<InviteRecord[]>([])
  const [inviteUrl, setInviteUrl] = useState('')
  const [activeInviteId, setActiveInviteId] = useState<string | null>(null)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteCopied, setInviteCopied] = useState(false)
  const [storageUsage, setStorageUsage] = useState<StorageUsage | null>(null)
  const [storageUsageBusy, setStorageUsageBusy] = useState(false)
  const [error, setError] = useState('')
  const [messageError, setMessageError] = useState('')
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messageScrollRef = useRef<HTMLDivElement>(null)
  const wallpaperInputRef = useRef<HTMLInputElement>(null)
  const pendingScrollRestoreRef = useRef<{ height: number; top: number } | null>(null)
  const activeConversationIdRef = useRef<string | null>(activeConversationId)
  const mediaInputRef = useRef<HTMLInputElement>(null)
  const pendingMessageRef = useRef<{ body: string; clientId: string } | null>(null)
  const conversationsRef = useRef<Conversation[]>([])
  activeConversationIdRef.current = activeConversationId

  const loadInvites = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { data, error: inviteError } = await supabase
      .from('invites')
      .select('id,created_at,expires_at,redeemed_at')
      .order('created_at', { ascending: false })
      .limit(10)
    if (inviteError) throw inviteError
    const rows = (data ?? []) as InviteRecord[]
    setInviteRecords(rows)
    return rows
  }, [])

  const loadStorageUsage = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.')
    setStorageUsageBusy(true)
    try {
      const { data, error: usageError } = await supabase.rpc('get_project_storage_usage')
      if (usageError) throw usageError
      const row = Array.isArray(data) ? data[0] : data
      if (
        !row
        || typeof row.used_bytes !== 'number'
        || typeof row.quota_bytes !== 'number'
        || typeof row.object_count !== 'number'
      ) {
        throw new Error('Supabase returned an invalid storage-usage result.')
      }
      setStorageUsage({
        used_bytes: row.used_bytes,
        quota_bytes: row.quota_bytes,
        object_count: row.object_count,
      })
    } finally {
      setStorageUsageBusy(false)
    }
  }, [])

  const loadProfile = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.')
    const { data, error: profileError } = await supabase
      .from('profiles')
      .select('id,username,avatar_url,bio')
      .eq('id', userId)
      .maybeSingle()
    if (profileError) throw profileError
    if (!data) throw new Error('Your profile could not be found. Sign out and sign in again.')
    setProfile(data as Profile)
    if (data.avatar_url) {
      const { data: avatar, error: avatarError } = await supabase
        .storage.from('avatars').createSignedUrl(data.avatar_url, 3600)
      if (avatarError) throw avatarError
      setAvatarUrls((current) => ({ ...current, [userId]: avatar.signedUrl }))
    } else {
      setAvatarUrls((current) => {
        const next = { ...current }
        delete next[userId]
        return next
      })
    }
    setProfileDraft({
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
        .select('id,user_low,user_high,conversation_type,name,updated_at')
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

    const conversationIds = nextConversations.map((conversation) => conversation.id)
    const nextMembersByConversation: Record<string, string[]> = {}
    if (conversationIds.length > 0) {
      const { data: memberRows, error: memberError } = await supabase
        .from('conversation_members')
        .select('conversation_id,user_id')
        .in('conversation_id', conversationIds)
      if (memberError) throw memberError
      for (const member of memberRows ?? []) {
        const list = nextMembersByConversation[member.conversation_id] ?? []
        list.push(member.user_id)
        nextMembersByConversation[member.conversation_id] = list
      }
    }
    setMembersByConversation(nextMembersByConversation)

    const peerIds = new Set<string>()
    for (const friendship of nextFriendships) {
      peerIds.add(friendship.user_low === userId ? friendship.user_high : friendship.user_low)
    }
    for (const memberIds of Object.values(nextMembersByConversation)) {
      for (const memberId of memberIds) {
        if (memberId !== userId) peerIds.add(memberId)
      }
    }
    for (const blockedUserId of nextBlockedUsers) peerIds.add(blockedUserId)

    const profileMap: Record<string, Profile> = {}
    const nextAvatarUrls: Record<string, string> = {}
    if (peerIds.size > 0) {
      const { data: peerProfiles, error: peersError } = await supabase
        .from('profiles')
        .select('id,username,avatar_url,bio')
        .in('id', [...peerIds])
      if (peersError) throw peersError
      for (const peerProfile of (peerProfiles ?? []) as Profile[]) {
        profileMap[peerProfile.id] = peerProfile
        if (peerProfile.avatar_url) {
          const { data: avatar, error: avatarError } = await supabase
            .storage.from('avatars').createSignedUrl(peerProfile.avatar_url, 3600)
          if (avatarError) throw avatarError
          nextAvatarUrls[peerProfile.id] = avatar.signedUrl
        }
      }
    }
    setProfiles(profileMap)
    setAvatarUrls((current) => ({ ...current, ...nextAvatarUrls }))

    if (conversationIds.length === 0) {
      setLatestMessages({})
      return
    }
    const { data: recentMessages, error: messagesError } = await supabase
      .from('messages')
      .select('id,conversation_id,sender_id,client_id,body,created_at,message_type,media_path,media_mime_type,media_name,media_size')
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
    if (view !== 'profile') return
    void loadInvites().catch((caught: unknown) => setError(getErrorMessage(caught)))
  }, [loadInvites, view])

  useEffect(() => {
    if (view !== 'profile') return
    void loadStorageUsage().catch((caught: unknown) => setError(getErrorMessage(caught)))
  }, [loadStorageUsage, view])

  useEffect(() => {
    const client = supabase
    if (!client || loading || !profile?.username) return
    const channel = client
      .channel(`tropas-space:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => {
        void loadSocialData().catch((caught: unknown) => setError(getErrorMessage(caught)))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_members' }, (payload) => {
        const newMember = payload.new as { user_id?: string }
        if (newMember.user_id === userId) {
          void loadSocialData().catch((caught: unknown) => setError(getErrorMessage(caught)))
        }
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
      setHasOlderMessages(false)
      setLoadingOlderMessages(false)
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
          .select('id,conversation_id,sender_id,client_id,body,created_at,message_type,media_path,media_mime_type,media_name,media_size')
          .eq('conversation_id', activeConversationId)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(MESSAGE_PAGE_SIZE + 1)
        if (!active) return
        if (messagesError) {
          setMessageError(getErrorMessage(messagesError))
          return
        }
        const page = (data ?? []) as Message[]
        setHasOlderMessages(page.length > MESSAGE_PAGE_SIZE)
        setMessages(page.slice(0, MESSAGE_PAGE_SIZE))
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

  useLayoutEffect(() => {
    const scrollPosition = pendingScrollRestoreRef.current
    if (scrollPosition) {
      const scrollContainer = messageScrollRef.current
      if (scrollContainer) {
        scrollContainer.scrollTop = scrollContainer.scrollHeight - scrollPosition.height + scrollPosition.top
      }
      pendingScrollRestoreRef.current = null
      return
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, activeConversationId])

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [activeConversationId, conversations],
  )
  const activePeerId = activeConversation?.conversation_type === 'direct' ? getPeerId(activeConversation, userId) : null
  const activePeer = activePeerId ? profiles[activePeerId] : null
  const activeConversationIsGroup = activeConversation?.conversation_type === 'group'
  const activeMemberIds = useMemo(() => {
    if (!activeConversation) return []
    const memberIds = activeConversationIsGroup
      ? membersByConversation[activeConversation.id] ?? []
      : activePeerId ? [userId, activePeerId] : [userId]
    return [...new Set(memberIds)]
  }, [activeConversation, activeConversationIsGroup, activePeerId, membersByConversation, userId])
  const acceptedFriendships = friendships.filter((friendship) => friendship.status === 'accepted')
  const incomingRequests = friendships.filter(
    (friendship) => friendship.status === 'pending' && friendship.requested_by !== userId,
  )
  const outgoingRequests = friendships.filter(
    (friendship) => friendship.status === 'pending' && friendship.requested_by === userId,
  )

  async function loadOlderMessages() {
    if (!supabase || !activeConversationId || !messages.length || loadingOlderMessages) return
    const requestedConversationId = activeConversationId
    const oldestMessage = messages[0]
    const scrollContainer = messageScrollRef.current
    setLoadingOlderMessages(true)
    setMessageError('')
    try {
      const { data, error: olderError } = await supabase
        .from('messages')
        .select('id,conversation_id,sender_id,client_id,body,created_at,message_type,media_path,media_mime_type,media_name,media_size')
        .eq('conversation_id', requestedConversationId)
        .or(`created_at.lt.${oldestMessage.created_at},and(created_at.eq.${oldestMessage.created_at},id.lt.${oldestMessage.id})`)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MESSAGE_PAGE_SIZE + 1)
      if (olderError) throw olderError
      if (activeConversationIdRef.current !== requestedConversationId) return
      const page = (data ?? []) as Message[]
      setHasOlderMessages(page.length > MESSAGE_PAGE_SIZE)
      const olderMessages = page.slice(0, MESSAGE_PAGE_SIZE).reverse()
      if (olderMessages.length > 0) {
        if (scrollContainer) {
          pendingScrollRestoreRef.current = {
            height: scrollContainer.scrollHeight,
            top: scrollContainer.scrollTop,
          }
        }
        setMessages((current) => [...olderMessages, ...current])
      }
    } catch (caught) {
      if (activeConversationIdRef.current === requestedConversationId) {
        setMessageError(getErrorMessage(caught))
      }
    } finally {
      setLoadingOlderMessages(false)
    }
  }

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
        .select('id,username,avatar_url,bio')
        .ilike('username', `%${term}%`)
        .neq('id', userId)
        .limit(12)
      if (searchError) throw searchError
      const results = (data ?? []) as Profile[]
      const resultAvatarUrls: Record<string, string> = {}
      for (const result of results) {
        if (!result.avatar_url) continue
        const { data: avatar, error: avatarError } = await supabase
          .storage.from('avatars').createSignedUrl(result.avatar_url, 3600)
        if (avatarError) throw avatarError
        resultAvatarUrls[result.id] = avatar.signedUrl
      }
      setAvatarUrls((current) => ({ ...current, ...resultAvatarUrls }))
      setSearchResults(results)
      if (!data?.length) setSearchMessage('No users found. Check the username and try again.')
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
      if (!data) throw new Error('Could not open this conversation. Please try again.')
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

  async function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setWorking(true)
    setError('')
    try {
      const { data, error: createError } = await supabase.rpc('create_group_conversation', {
        group_name: groupName,
        member_user_ids: groupMemberIds,
      })
      if (createError) throw createError
      if (!data) throw new Error('The group was not created. Try again.')
      const newConversationId = data as string
      setGroupName('')
      setGroupMemberIds([])
      setGroupFormOpen(false)
      setView('chats')
      setActiveConversationId(newConversationId)
      await loadSocialData()
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  function recordSentMessage(sentMessage: Message) {
    setMessages((current) => current.some((message) => message.id === sentMessage.id)
      ? current
      : [...current, sentMessage])
    setLatestMessages((current) => ({ ...current, [sentMessage.conversation_id]: sentMessage }))
    setConversations((current) => current
      .map((conversation) => conversation.id === sentMessage.conversation_id
        ? { ...conversation, updated_at: sentMessage.created_at }
        : conversation)
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at)))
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
        message_type: 'text',
        media_path: null,
        media_mime_type: null,
        media_name: null,
        media_size: null,
      })
      if (sendError) throw sendError
      const sentMessage = Array.isArray(data) ? data[0] as Message | undefined : undefined
      if (!sentMessage) throw new Error('Message was not confirmed. Try sending it again.')
      recordSentMessage(sentMessage)
      if (pendingMessageRef.current?.clientId === clientMessageId) pendingMessageRef.current = null
      setDraftMessage('')
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  async function sendMedia(file: File) {
    if (!supabase || !activeConversationId) return
    if (!allowedMediaTypes.has(file.type)) {
      setError('Choose an image, MP4/WebM/QuickTime video, audio clip, PDF, or text file.')
      return
    }
    setUploadingMedia(true)
    setError('')
    let uploadedPath: string | null = null
    let uploadedSuccessfully = false
    let sendAttempted = false
    const clientMessageId = crypto.randomUUID()
    try {
      const uploadFile = await compressImage(file)
      if (uploadFile.size > MAX_MEDIA_BYTES) {
        throw new Error('Files must be 25 MB or smaller. Try a smaller file.')
      }
      const mediaType: MessageType = uploadFile.type.startsWith('image/')
        ? 'image'
        : uploadFile.type.startsWith('video/') ? 'video' : 'file'
      const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'attachment'
      uploadedPath = `${activeConversationId}/${userId}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await supabase.storage.from('chat-media').upload(uploadedPath, uploadFile, {
        contentType: uploadFile.type,
        cacheControl: '3600',
        upsert: false,
      })
      if (uploadError) throw uploadError
      uploadedSuccessfully = true
      sendAttempted = true
      const { data, error: sendError } = await supabase.rpc('send_message', {
        target_conversation_id: activeConversationId,
        message_body: draftMessage.trim(),
        client_message_id: clientMessageId,
        message_type: mediaType,
        media_path: uploadedPath,
        media_mime_type: uploadFile.type,
        media_name: uploadFile.name.slice(0, 255),
        media_size: uploadFile.size,
      })
      if (sendError) throw sendError
      const sentMessage = Array.isArray(data) ? data[0] as Message | undefined : undefined
      if (!sentMessage) throw new Error('The file was uploaded, but the message was not confirmed.')
      recordSentMessage(sentMessage)
      setDraftMessage('')
    } catch (caught) {
      if (uploadedSuccessfully && uploadedPath && sendAttempted) {
        const { data: existingMessage, error: lookupError } = await supabase
          .from('messages')
          .select('id,conversation_id,sender_id,client_id,body,created_at,message_type,media_path,media_mime_type,media_name,media_size')
          .eq('sender_id', userId)
          .eq('client_id', clientMessageId)
          .maybeSingle()
        if (lookupError) {
          setError(`${getErrorMessage(caught)} The send status is uncertain; reload before trying again.`)
          return
        }
        if (existingMessage) {
          recordSentMessage(existingMessage as Message)
          setDraftMessage('')
          return
        }
      }
      if (uploadedSuccessfully && uploadedPath) {
        const { error: cleanupError } = await supabase.storage.from('chat-media').remove([uploadedPath])
        if (cleanupError) {
          setError(`${getErrorMessage(caught)} Uploaded-file cleanup also failed: ${cleanupError.message}`)
          return
        }
      }
      setError(getErrorMessage(caught))
    } finally {
      setUploadingMedia(false)
    }
  }

  async function uploadAvatar(file: File) {
    if (!supabase) return
    if (!file.type.startsWith('image/') || !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'].includes(file.type)) {
      setError('Profile photos must be a JPEG, PNG, WebP, GIF, or supported iPhone photo.')
      return
    }
    if (file.size > MAX_MEDIA_BYTES) {
      setError('Choose a profile photo smaller than 25 MB.')
      return
    }
    setSavingProfile(true)
    setError('')
    let uploadedPath: string | null = null
    try {
      const avatarFile = await compressImage(file)
      if (avatarFile.size > MAX_AVATAR_BYTES) throw new Error('The compressed profile photo is still over 5 MB.')
      const extension = avatarFile.type === 'image/jpeg' ? 'jpg' : avatarFile.type.split('/')[1]
      uploadedPath = `${userId}/${crypto.randomUUID()}.${extension}`
      const { error: uploadError } = await supabase.storage.from('avatars').upload(uploadedPath, avatarFile, {
        contentType: avatarFile.type,
        cacheControl: '3600',
        upsert: false,
      })
      if (uploadError) throw uploadError
      const { data: signedAvatar, error: signedError } = await supabase
        .storage.from('avatars').createSignedUrl(uploadedPath, 3600)
      if (signedError) throw signedError
      const { data, error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: uploadedPath })
        .eq('id', userId)
        .select('id,username,avatar_url,bio')
        .single()
      if (updateError) throw updateError
      setProfile(data as Profile)
      setAvatarUrls((current) => ({ ...current, [userId]: signedAvatar.signedUrl }))
      const previousPath = profile?.avatar_url
      if (previousPath && previousPath !== uploadedPath) {
        const { error: removeError } = await supabase.storage.from('avatars').remove([previousPath])
        if (removeError) setError(`Photo updated, but the old file could not be removed: ${removeError.message}`)
      }
    } catch (caught) {
      if (uploadedPath) {
        const { error: cleanupError } = await supabase.storage.from('avatars').remove([uploadedPath])
        if (cleanupError) {
          setError(`${getErrorMessage(caught)} Uploaded-photo cleanup also failed: ${cleanupError.message}`)
          return
        }
      }
      setError(getErrorMessage(caught))
    } finally {
      setSavingProfile(false)
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const username = profileDraft.username.trim().replace(/^@/, '').toLowerCase()
    const bio = profileDraft.bio.trim()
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
        .update({ display_name: username, username, bio })
        .eq('id', userId)
        .select('id,username,avatar_url,bio')
        .single()
      if (profileError) throw profileError
      setProfile(data as Profile)
      setProfileDraft({ username, bio })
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

  async function createInviteLink() {
    if (!supabase) return
    setInviteBusy(true)
    setInviteCopied(false)
    setError('')
    try {
      const { data, error: inviteError } = await supabase.rpc('create_invite')
      if (inviteError) throw inviteError
      if (typeof data !== 'string' || !/^[a-f0-9]{64}$/.test(data)) {
        throw new Error('Supabase did not return a valid invite code.')
      }
      const invite = new URL(window.location.origin)
      invite.searchParams.set('invite', data)
      setInviteUrl(invite.toString())
      const records = await loadInvites()
      setActiveInviteId(records[0]?.id ?? null)
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  async function copyInviteLink() {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setInviteCopied(true)
      setError('')
    } catch (caught) {
      setInviteCopied(false)
      setError(`Could not copy the invite link: ${getErrorMessage(caught)}`)
    }
  }

  async function revokeInvite(inviteId: string) {
    if (!supabase) return
    setInviteBusy(true)
    setError('')
    try {
      const { error: revokeError } = await supabase.rpc('revoke_invite', {
        target_invite_id: inviteId,
      })
      if (revokeError) throw revokeError
      await loadInvites()
      if (activeInviteId === inviteId) {
        setActiveInviteId(null)
        setInviteUrl('')
        setInviteCopied(false)
      }
    } catch (caught) {
      setError(getErrorMessage(caught))
    } finally {
      setInviteBusy(false)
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
        <Avatar name={person.username || ''} url={avatarUrls[person.id]} />
        <div className="person-info">
          <strong>@{person.username}</strong>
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

  function conversationItem(conversation: Conversation) {
    const peerId = getPeerId(conversation, userId)
    const peer = peerId ? profiles[peerId] : undefined
    const lastMessage = latestMessages[conversation.id]
    const isGroup = conversation.conversation_type === 'group'
    const name = isGroup ? conversation.name || 'Group chat' : `@${peer?.username || 'friend'}`
    const preview = lastMessage
      ? lastMessage.body || (lastMessage.message_type === 'image' ? 'Image' : lastMessage.message_type === 'video' ? 'Video' : 'Attachment')
      : isGroup
        ? `${membersByConversation[conversation.id]?.length ?? 0} members`
        : `@${peer?.username ?? 'friend'}`

    return (
      <button
        className={`conversation-item ${activeConversationId === conversation.id ? 'selected' : ''}`}
        key={conversation.id}
        type="button"
        onClick={() => setActiveConversationId(conversation.id)}
      >
        <Avatar name={name} url={peerId ? avatarUrls[peerId] : undefined} />
        <span className="conversation-item-copy">
          <span className="conversation-item-top"><strong>{name}</strong><time>{lastMessage ? formatConversationTime(lastMessage.created_at) : ''}</time></span>
          <span className="conversation-preview">{preview}</span>
        </span>
      </button>
    )
  }

  async function handleWallpaperSelection(file: File | null) {
    setSavingWallpaper(true)
    try {
      await onSaveWallpaper(file)
    } finally {
      setSavingWallpaper(false)
    }
  }

  if (loading) {
    return (
      <main className="chat-loading">
        <div className="chat-loading-mark">T</div>
        <p>Opening Tropas…</p>
        <div className="chat-loading-bar" />
      </main>
    )
  }

  if (!profile?.username) {
    return (
      <main className="profile-setup-page">
        <section className="profile-setup-card">
          <div className="tropas-emblem" aria-hidden="true">T</div>
          <p className="eyebrow">YOUR PROFILE</p>
          <h1>Set up your profile.</h1>
          <p className="setup-copy">Choose a username friends can find. Your email stays private.</p>
          {passwordUpdated && <p className="form-message form-success" role="status">Your password has been updated.</p>}
          {error && <p className="form-message form-error" role="alert">{error}</p>}
          <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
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
              placeholder="A line about you"
            />
            <button className="primary-button" type="submit" disabled={savingProfile}>
              <span>{savingProfile ? 'Saving…' : 'Save profile'}</span><span aria-hidden="true">↗</span>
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
        <a className="brand-lockup chat-brand" href="/" aria-label="Tropas home">
          <TropasMark small />
          <span className="brand-name">tropas</span>
        </a>
        <div className="chat-account">
          <span className={`realtime-indicator ${realtimeStatus === 'SUBSCRIBED' ? 'is-live' : ''}`} title={realtimeStatus === 'SUBSCRIBED' ? 'Realtime connected' : 'Connecting to realtime'}>
            <span />{realtimeStatus === 'SUBSCRIBED' ? 'Live' : 'Connecting'}
          </span>
          <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="account-chip" type="button" onClick={() => setView('profile')} aria-label="Open your profile">
            <Avatar name={profile.username || ''} url={avatarUrls[userId]} />
            <span>@{profile.username}</span>
          </button>
          <button className="signout-link" type="button" onClick={() => void onSignOut()} disabled={signOutBusy}>
            {signOutBusy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </header>

      <div className={`chat-workspace ${view !== 'chats' ? 'chat-workspace-single' : ''} ${view === 'chats' && activeConversation ? 'chat-workspace-open' : ''} ${view === 'chats' && !activeConversation ? 'chat-workspace-list' : ''}`}>
        <nav className="space-rail" aria-label="Tropas navigation">
          <a className="space-rail-home" href="/" aria-label="Tropas home" title="Tropas home">
            <TropasMark className="tropas-mark-rail" />
          </a>
          <span className="space-rail-divider" />
          <button
            className={`space-rail-button ${view === 'chats' ? 'active' : ''}`}
            type="button"
            onClick={() => setView('chats')}
            aria-label="Chats"
            aria-current={view === 'chats' ? 'page' : undefined}
            title="Chats"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5.5 3v-3H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" />
              <path d="M8 10h8M8 14h5" />
            </svg>
            <span className="space-rail-label">Chats</span>
          </button>
          <button
            className={`space-rail-button ${view === 'people' ? 'active' : ''}`}
            type="button"
            onClick={() => setView('people')}
            aria-label="People"
            aria-current={view === 'people' ? 'page' : undefined}
            title="People"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="9" cy="8" r="3.25" />
              <path d="M3.5 19v-1.25a5.5 5.5 0 0 1 11 0V19zM16 5.5a3.25 3.25 0 0 1 0 6.5M17 14a4.5 4.5 0 0 1 3.5 4.4V19h-3" />
            </svg>
            <span className="space-rail-label">People</span>
            {incomingRequests.length > 0 && <span className="space-rail-count">{incomingRequests.length}</span>}
          </button>
          <button
            className={`space-rail-button ${view === 'profile' ? 'active' : ''}`}
            type="button"
            onClick={() => setView('profile')}
            aria-label="Profile"
            aria-current={view === 'profile' ? 'page' : undefined}
            title="Profile"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="12" cy="8" r="3.5" />
              <path d="M4.5 20a7.5 7.5 0 0 1 15 0z" />
            </svg>
            <span className="space-rail-label">Profile</span>
          </button>
        </nav>

        {view === 'chats' && (
          <aside className={`conversation-list ${activeConversation ? 'conversation-list-mobile-hidden' : ''}`} aria-label="Your chats">
            <div className="conversation-list-heading">
              <div>
                <p className="eyebrow">YOUR INBOX</p>
                <h1>Messages</h1>
              </div>
              <button className="new-chat-button" type="button" onClick={() => setView('people')} aria-label="Find a friend to chat with">＋</button>
            </div>
            {error && <p className="chat-alert" role="alert">{error}</p>}
            {passwordUpdated && <p className="form-message form-success" role="status">Your password has been updated.</p>}
            {conversations.length === 0 ? (
              <div className="conversation-empty">
                <span aria-hidden="true">✿</span>
                <strong>No chats yet.</strong>
                <p>Find someone to start a conversation.</p>
                <button className="people-primary" type="button" onClick={() => setView('people')}>Find people</button>
              </div>
            ) : (
              <div className="conversation-items">
                {conversations.some((conversation) => conversation.conversation_type === 'group') && (
                  <p className="conversation-category">GROUP CHATS</p>
                )}
                {conversations.filter((conversation) => conversation.conversation_type === 'group').map(conversationItem)}
                {conversations.some((conversation) => conversation.conversation_type === 'direct') && (
                  <p className="conversation-category">DIRECT MESSAGES</p>
                )}
                {conversations.filter((conversation) => conversation.conversation_type === 'direct').map(conversationItem)}
              </div>
            )}
          </aside>
        )}

        <section className="chat-main">
          {view === 'chats' && activeConversation && (activeConversationIsGroup || activePeer) && (
            <>
              <header className="conversation-header">
                <button className="mobile-back" type="button" onClick={() => setActiveConversationId(null)} aria-label="Back to chats">←</button>
                <Avatar
                  name={activeConversationIsGroup ? activeConversation.name || 'Group chat' : activePeer?.username || 'Friend'}
                  url={activePeerId ? avatarUrls[activePeerId] : undefined}
                />
                <div>
                  <h2>{activeConversationIsGroup ? activeConversation.name : `@${activePeer?.username || 'friend'}`}</h2>
                  {activeConversationIsGroup && <p>{membersByConversation[activeConversation.id]?.length ?? 0} members</p>}
                </div>
                <span className="conversation-header-note">{activeConversationIsGroup ? 'Group chat' : 'Private chat'}</span>
              </header>
              <div className="message-scroll" aria-live="polite" ref={messageScrollRef}>
                {hasOlderMessages && !loadingMessages && (
                  <button
                    className="load-older-messages"
                    type="button"
                    onClick={() => void loadOlderMessages()}
                    disabled={loadingOlderMessages}
                  >
                    {loadingOlderMessages ? 'Loading older messages…' : 'Load older messages'}
                  </button>
                )}
                {loadingMessages ? (
                  <div className="message-empty"><span className="loading-pulse" /> Loading your conversation…</div>
                ) : messageError ? (
                  <p className="chat-alert" role="alert">{messageError}</p>
                ) : messages.length === 0 ? (
                  <div className="message-empty">
                    <span aria-hidden="true">✦</span>
                    <strong>No messages yet.</strong>
                    <p>Say hello to start chatting.</p>
                  </div>
                ) : (
                  messages.map((message) => {
                    const sender = profiles[message.sender_id]
                    return (
                      <article className={`message-row ${message.sender_id === userId ? 'message-own' : ''}`} key={message.id}>
                        {message.sender_id !== userId && (
                          <Avatar
                            name={sender?.username || activePeer?.username || 'Friend'}
                            url={avatarUrls[message.sender_id] ?? (activePeerId ? avatarUrls[activePeerId] : undefined)}
                            className="message-avatar"
                          />
                        )}
                        <div className="message-bubble">
                          {activeConversationIsGroup && message.sender_id !== userId && <span className="message-sender-label">@{sender?.username || 'member'}</span>}
                          {message.message_type !== 'text' && message.media_path && <MessageMedia message={message} />}
                          {message.body && <p>{message.body}</p>}
                          <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                        </div>
                      </article>
                    )
                  })
                )}
                <div ref={messagesEndRef} />
              </div>
              {error && <p className="chat-inline-error" role="alert">{error}</p>}
              {uploadingMedia && <p className="uploading-notice" role="status">Uploading attachment…</p>}
              <form className="message-composer" onSubmit={(event) => void sendMessage(event)}>
                <input
                  ref={mediaInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,video/mp4,video/webm,video/quicktime,audio/webm,audio/mpeg,audio/ogg,audio/mp4,audio/aac,audio/wav,application/pdf,text/plain"
                  aria-label="Choose an image, video, audio clip, or file"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (file) void sendMedia(file)
                  }}
                />
                <button
                  className="attachment-button"
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  disabled={working || uploadingMedia}
                  aria-label="Attach a picture or media"
                  title="Attach a picture or media"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
                    <circle cx="9" cy="10" r="1.5" />
                    <path d="m5 17 4.5-4 3.2 2.5 2.4-2 3.9 3.5" />
                  </svg>
                </button>
                <textarea
                  aria-label="Write a message"
                  placeholder={activeConversationIsGroup ? 'Write to the group…' : `Write to @${activePeer?.username || 'your friend'}…`}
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
                <button type="submit" disabled={working || uploadingMedia || !draftMessage.trim()} aria-label="Send message">↗</button>
              </form>
            </>
          )}

          {view === 'chats' && !activeConversation && (
            <div className="chat-welcome">
              <p className="eyebrow">TARA, TROPA</p>
              <h2>Usap tayo,<br /><span>tropa.</span></h2>
              <p>Pili ka ng chat, o hanap ng kausap.</p>
              <button className="people-primary" type="button" onClick={() => setView('people')}>Find your people</button>
            </div>
          )}

          {view === 'people' && (
            <section className="people-view">
              <div className="people-heading">
                <p className="eyebrow">PEOPLE</p>
                <h1>Find people.</h1>
                <p>Search by username. Emails stay private.</p>
                <button className="people-primary" type="button" onClick={() => setGroupFormOpen((open) => !open)}>
                  {groupFormOpen ? 'Cancel group' : 'Create group'}
                </button>
              </div>
              {error && <p className="chat-alert" role="alert">{error}</p>}
              {groupFormOpen && (
                <form className="group-form" onSubmit={(event) => void createGroup(event)}>
                  <label htmlFor="group-name">Group name</label>
                  <input
                    id="group-name"
                    value={groupName}
                    maxLength={50}
                    onChange={(event) => setGroupName(event.target.value)}
                    placeholder="Weekend plans"
                    required
                  />
                  <fieldset>
                    <legend>Add friends</legend>
                    {acceptedFriendships.length === 0 && <p>Add a friend before creating a group.</p>}
                    {acceptedFriendships.map((friendship) => {
                      const memberId = friendship.user_low === userId ? friendship.user_high : friendship.user_low
                      const person = profiles[memberId]
                      if (!person) return null
                      const checked = groupMemberIds.includes(memberId)
                      return (
                        <label className="group-friend-option" key={memberId}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setGroupMemberIds((current) => checked
                              ? current.filter((id) => id !== memberId)
                              : [...current, memberId])}
                          />
                          <Avatar name={person.username || ''} url={avatarUrls[memberId]} />
                          <span>@{person.username}</span>
                        </label>
                      )
                    })}
                  </fieldset>
                  <button className="people-primary" type="submit" disabled={working || !groupName.trim() || groupMemberIds.length === 0}>
                    {working ? 'Creating…' : `Create group${groupMemberIds.length ? ` · ${groupMemberIds.length + 1} people` : ''}`}
                  </button>
                </form>
              )}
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
                <div className="people-empty"><span aria-hidden="true">＋</span><strong>No people yet.</strong><p>Search a username to connect.</p></div>
              )}
            </section>
          )}

          {view === 'profile' && (
            <section className="people-view profile-view">
              <div className="people-heading">
                <p className="eyebrow">PROFILE</p>
                <h1>Your profile.</h1>
                <p>Your username helps friends find you. Your email stays private.</p>
              </div>
              {error && <p className="chat-alert" role="alert">{error}</p>}
              <div className="profile-photo-controls">
                <Avatar name={profile.username || ''} url={avatarUrls[userId]} className="profile-photo-preview" />
                <div>
                  <strong>Profile picture</strong>
                  <p>JPG, PNG, WebP, GIF or iPhone photo · 25 MB upload max</p>
                  <label className="people-quiet avatar-upload-button" htmlFor="profile-photo-upload">
                    {savingProfile ? 'Uploading…' : 'Choose photo'}
                  </label>
                  <input
                    className="sr-only"
                    id="profile-photo-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      if (file) void uploadAvatar(file)
                    }}
                  />
                </div>
              </div>
              <section className="wallpaper-panel" aria-labelledby="wallpaper-title">
                <div className="wallpaper-panel-copy">
                  <h2 id="wallpaper-title">Background image</h2>
                  <p>Personalize your view. Your image is resized on this device and stays in this browser—not uploaded to Tropas.</p>
                </div>
                <input
                  ref={wallpaperInputRef}
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Choose a background image"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0] ?? null
                    event.currentTarget.value = ''
                    if (file) void handleWallpaperSelection(file)
                  }}
                />
                <div className="wallpaper-panel-actions">
                  <button
                    className="people-primary"
                    type="button"
                    onClick={() => wallpaperInputRef.current?.click()}
                    disabled={savingWallpaper}
                  >
                    {savingWallpaper ? 'Preparing…' : wallpaperActive ? 'Change image' : 'Choose image'}
                  </button>
                  {wallpaperActive && (
                    <button
                      className="people-quiet"
                      type="button"
                      onClick={() => void handleWallpaperSelection(null)}
                      disabled={savingWallpaper}
                    >
                      Remove image
                    </button>
                  )}
                </div>
                {wallpaperError && <p className="wallpaper-error" role="alert">{wallpaperError}</p>}
              </section>
              <form className="profile-form profile-form-panel" onSubmit={(event) => void saveProfile(event)}>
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
                  placeholder="A line about you"
                />
                <button className="people-primary" type="submit" disabled={savingProfile}>
                  {savingProfile ? 'Saving…' : 'Save profile'}
                </button>
              </form>
              <section className="invite-panel" aria-labelledby="invite-panel-title">
                <div className="invite-panel-heading">
                  <div>
                    <h2 id="invite-panel-title">Invite your friends</h2>
                    <p>Each link works once and expires in 7 days. Keep it private.</p>
                  </div>
                  <button className="people-primary" type="button" onClick={() => void createInviteLink()} disabled={inviteBusy}>
                    {inviteBusy ? 'Working…' : 'Create invite'}
                  </button>
                </div>
                {inviteUrl && (
                  <div className="invite-link">
                    <label htmlFor="share-invite-link">Your invite link</label>
                    <div className="invite-link-row">
                      <input
                        id="share-invite-link"
                        type="text"
                        value={inviteUrl}
                        readOnly
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <button className="people-quiet" type="button" onClick={() => void copyInviteLink()}>
                        {inviteCopied ? 'Copied' : 'Copy link'}
                      </button>
                    </div>
                  </div>
                )}
                <div className="invite-records">
                  {inviteRecords
                    .filter((invite) => !invite.redeemed_at && new Date(invite.expires_at).getTime() > Date.now())
                    .map((invite) => (
                      <div className="invite-record" key={invite.id}>
                        <span>Active until {new Date(invite.expires_at).toLocaleDateString()}</span>
                        <button className="people-quiet" type="button" onClick={() => void revokeInvite(invite.id)} disabled={inviteBusy}>
                          Revoke
                        </button>
                      </div>
                    ))}
                  {inviteRecords.every((invite) => invite.redeemed_at || new Date(invite.expires_at).getTime() <= Date.now()) && (
                    <p className="invite-empty">No active invites. Share a link with someone you know.</p>
                  )}
                </div>
              </section>
              <section className="storage-usage-panel" aria-labelledby="storage-usage-title">
                <div className="invite-panel-heading">
                  <div>
                    <h2 id="storage-usage-title">Project storage</h2>
                    <p>Project total; the Free allowance may be shared with other projects.</p>
                  </div>
                  <button
                    className="people-quiet"
                    type="button"
                    onClick={() => void loadStorageUsage().catch((caught: unknown) => setError(getErrorMessage(caught)))}
                    disabled={storageUsageBusy}
                  >
                    {storageUsageBusy ? 'Checking…' : 'Refresh'}
                  </button>
                </div>
                {storageUsage ? (
                  <>
                    <div className="storage-usage-label">
                      <strong>{formatBytes(storageUsage.used_bytes)}</strong>
                      <span>of {formatBytes(storageUsage.quota_bytes)}</span>
                    </div>
                    <progress
                      className="storage-usage-progress"
                      value={Math.min(storageUsage.used_bytes, storageUsage.quota_bytes)}
                      max={storageUsage.quota_bytes}
                      aria-label={`${formatBytes(storageUsage.used_bytes)} of ${formatBytes(storageUsage.quota_bytes)} storage used`}
                    />
                    <p className="storage-usage-caption">
                      {storageUsage.object_count.toLocaleString()} stored files across the project.
                      {storageUsage.used_bytes >= storageUsage.quota_bytes && ' Free storage limit reached.'}
                    </p>
                  </>
                ) : (
                  <p className="storage-usage-caption">
                    {storageUsageBusy ? 'Checking project storage…' : 'Storage usage is not available yet.'}
                  </p>
                )}
              </section>
              <div className="profile-security">
                <span className="status-dot" />
                Signed in as <strong>{session.user.email}</strong>
              </div>
            </section>
          )}
        </section>

        {view === 'chats' && activeConversation && (
          <aside className="member-panel" aria-label="People in this chat">
            <div className="member-panel-heading">
              <p className="eyebrow">THE CREW</p>
              <h2>{activeConversationIsGroup ? 'In this group' : 'In this chat'}</h2>
              <span>{activeMemberIds.length} {activeMemberIds.length === 1 ? 'person' : 'people'}</span>
            </div>
            <div className="member-list">
              {activeMemberIds.map((memberId) => {
                const person = memberId === userId ? profile : profiles[memberId]
                if (!person) return null
                const name = person.username ? `@${person.username}` : '@friend'
                return (
                  <div className="member-item" key={memberId}>
                    <Avatar name={person.username || ''} url={avatarUrls[memberId]} />
                    <span className="member-item-copy">
                      <strong>{name}</strong>
                      <small>{memberId === userId ? 'You' : 'Member'}</small>
                    </span>
                  </div>
                )
              })}
            </div>
          </aside>
        )}
      </div>
      <footer className="chat-footer">Tropas · your crew, in one place.</footer>
    </main>
  )
}

export default ChatApp
