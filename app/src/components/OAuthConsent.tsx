import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

type AuthorizationDetails = {
  client: { name?: string }
  redirect_uri?: string
  scope?: string
}

export default function OAuthConsent({ authorizationId }: { authorizationId: string }) {
  const [details, setDetails] = useState<AuthorizationDetails | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'approve' | 'deny' | ''>('')

  useEffect(() => {
    let active = true
    supabase!.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (!active) return
      if (error) setError(error.message)
      else setDetails(data as AuthorizationDetails)
    })
    return () => { active = false }
  }, [authorizationId])

  const decide = async (decision: 'approve' | 'deny') => {
    setBusy(decision)
    setError('')
    const result = decision === 'approve'
      ? await supabase!.auth.oauth.approveAuthorization(authorizationId)
      : await supabase!.auth.oauth.denyAuthorization(authorizationId)

    if (result.error) {
      setError(result.error.message)
      setBusy('')
      return
    }
    window.location.assign(result.data.redirect_url)
  }

  return (
    <div className="login-screen">
      <section className="login-card oauth-card" aria-busy={!details && !error}>
        <div className="rail-logo" style={{ fontSize: 28, marginBottom: 4 }}>SD</div>
        <h1>Connect {details?.client?.name || 'ChatGPT'}</h1>
        {!details && !error && <p>Loading the authorization request…</p>}
        {details && (
          <>
            <p>Allow this connection to list and add tasks in your own Structured schedule.</p>
            <div className="oauth-permissions">
              <strong>Requested access</strong>
              <span>Read your scheduled tasks</span>
              <span>Add tasks to your schedule</span>
              {details.scope && <small>OAuth scopes: {details.scope.split(' ').join(', ')}</small>}
            </div>
            {details.redirect_uri && <small className="oauth-redirect">Returns to {details.redirect_uri}</small>}
          </>
        )}
        {error && <div className="oauth-error" role="alert">{error}</div>}
        <div className="oauth-actions">
          <button className="btn" disabled={!details || Boolean(busy)} onClick={() => decide('deny')}>
            {busy === 'deny' ? 'Denying…' : 'Deny'}
          </button>
          <button className="btn primary" disabled={!details || Boolean(busy)} onClick={() => decide('approve')}>
            {busy === 'approve' ? 'Connecting…' : 'Allow'}
          </button>
        </div>
      </section>
    </div>
  )
}
