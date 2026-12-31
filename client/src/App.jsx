import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import Onboarding from './Onboarding'
import Dashboard from './Dashboard'
import Lists from './Lists'
import CurrentPrices from './CurrentPrices'

function SignIn({ onSignedIn }) {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      const { user } = await (signup ? api.signup : api.login)({
        username: fields.get('username'),
        password: fields.get('password'),
      })
      onSignedIn(user)
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="card">
      <h2>{signup ? 'Create an account' : 'Sign in'}</h2>
      <form key={signup} className="inline" onSubmit={submit}>
        <label>Username <input name="username" autoComplete="username" required maxLength={32} /></label>
        <label>Password <input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 12 : undefined} maxLength={128} /></label>
        <button className="primary" disabled={pending}>{signup ? 'Create account' : 'Sign in'}</button>
      </form>
      {signup && <p className="muted">Use a password with at least 12 characters.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="link" disabled={pending} onClick={() => { setSignup(!signup); setError('') }}>
        {signup ? 'Back to sign in' : 'Create an account'}
      </button>
    </section>
  )
}

export default function App() {
  const [user, setUser] = useState(undefined)
  const [error, setError] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    let active = true
    const expire = () => {
      setUser(null)
      setError('Your session ended. Sign in to continue.')
    }
    api.session().then(({ user }) => {
      if (active) setUser(user)
    }).catch((err) => {
      if (active) setError(err.message)
    })
    window.addEventListener('grocery:session-expired', expire)
    return () => {
      active = false
      window.removeEventListener('grocery:session-expired', expire)
    }
  }, [])

  async function signOut() {
    setSigningOut(true)
    setError('')
    try {
      await api.logout()
      setUser(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className={user ? 'app signed-in' : 'app'}>
      <header>
        <h1>Grocery Manager</h1>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {user === undefined
        ? !error && <p>Checking session...</p>
        : user
          ? <Groceries key={user.id} username={user.username} onSignOut={signOut} signingOut={signingOut} />
          : <SignIn onSignedIn={(account) => { setError(''); setUser(account) }} />}
    </div>
  )
}

function Groceries({ username, onSignOut, signingOut }) {
  const [items, setItems] = useState(null)
  const [tab, setTab] = useState('dashboard')
  const [error, setError] = useState('')

  const refresh = () => api.items().then((data) => { setItems(data); setError('') }).catch((err) => setError(err.message))
  const pendingSaves = useRef(new Map())

  function saveItem(id, changes) {
    const pending = pendingSaves.current
    const previous = pending.get(id)
    const write = async () => {
      const saved = await api.updateItem(id, changes)
      const fields = Object.fromEntries(Object.keys(changes).map((field) => [field, saved[field]]))
      setItems((current) => current.map((item) => item.id === id ? { ...item, ...fields } : item))
    }
    const next = (previous ? previous.then(write, write) : write()).finally(() => {
      if (pending.get(id) === next) pending.delete(id)
    })
    pending.set(id, next)
    return next
  }
  useEffect(() => {
    refresh()
  }, [])

  return (
    <>
      <aside className="sidebar">
        <div className="sidebar-account inline">
          <span>{username}</span>
          <button onClick={onSignOut} disabled={signingOut}>Sign out</button>
        </div>
        <nav aria-label="Grocery views">
          <button className={tab === 'dashboard' || (tab === 'lists' && !items?.length) ? 'active' : ''} onClick={() => setTab('dashboard')}>
            Inventory
          </button>
          {items?.length > 0 && (
            <button className={tab === 'lists' ? 'active' : ''} onClick={() => setTab('lists')}>
              Shopping Lists
            </button>
          )}
          <button className={tab === 'prices' ? 'active' : ''} onClick={() => setTab('prices')}>
            Current Prices
          </button>
        </nav>
      </aside>
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {!items ? (
          !error && <p>Loading inventory...</p>
        ) : tab === 'prices' ? (
          <CurrentPrices items={items} />
        ) : items.length === 0 ? (
          <Onboarding refresh={refresh} />
        ) : tab === 'dashboard' ? (
          <Dashboard items={items} refresh={refresh} saveItem={saveItem} />
        ) : (
          <Lists items={items} refresh={refresh} waitForInventorySaves={() => Promise.all(pendingSaves.current.values())} />
        )}
      </main>
    </>
  )
}
