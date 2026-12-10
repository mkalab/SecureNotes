import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import './App.css'

const colors = ['#fff8c5', '#fde2e2', '#dbeafe', '#dcfce7', '#f3e8ff', '#ffffff']
const googleAuthErrors = {
  google_unavailable: 'Đăng nhập Google chưa được cấu hình trên máy chủ này.',
  google_failed: 'Không thể hoàn tất đăng nhập Google. Vui lòng thử lại.',
  admin_two_factor_required: 'Tài khoản quản trị phải bật xác minh hai bước trước khi đăng nhập.',
}
const googleAuthStatuses = {
  two_factor_required: 'Nhập mã từ ứng dụng xác thực hoặc một mã dự phòng.',
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers)
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json')

  if (options.method === 'POST') {
    const csrf = await fetch('/api/csrf', { credentials: 'same-origin' })
    if (!csrf.ok) throw new Error('Không lấy được mã bảo vệ CSRF.')
    const { requestToken } = await csrf.json()
    headers.set('X-CSRF-TOKEN', requestToken)
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'same-origin',
  })

  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(data?.error ?? data?.title ?? `Yêu cầu thất bại (${response.status}).`)
  }
  return data
}

function AttachmentPanel({ noteId, onError }) {
  const [attachments, setAttachments] = useState([])
  const [busy, setBusy] = useState(false)
  const [panelError, setPanelError] = useState('')
  const fileInput = useRef(null)

  useEffect(() => {
    let active = true
    request(`/api/notes/${noteId}/attachments`)
      .then((result) => {
        if (active) setAttachments(result)
      })
      .catch((loadError) => {
        if (active) setPanelError(loadError.message)
      })
    return () => {
      active = false
    }
  }, [noteId])

  const loadAttachments = useCallback(async () => {
    setAttachments(await request(`/api/notes/${noteId}/attachments`))
  }, [noteId])

  async function uploadFile(event) {
    const [file] = event.target.files ?? []
    event.target.value = ''
    if (!file) return

    setBusy(true)
    setPanelError('')
    try {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error('Mỗi tệp được giới hạn tối đa 10 MiB.')
      }

      const body = new FormData()
      body.append('file', file)
      await request(`/api/notes/${noteId}/attachments`, { method: 'POST', body })
      await loadAttachments()
    } catch (uploadError) {
      setPanelError(uploadError.message)
      onError(uploadError.message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteAttachment(attachment) {
    if (!window.confirm(`Xóa tệp "${attachment.fileName}"?`)) return
    setPanelError('')
    try {
      await request(`/api/notes/${noteId}/attachments/${attachment.attachmentId}/delete`, { method: 'POST' })
      await loadAttachments()
    } catch (deleteError) {
      setPanelError(deleteError.message)
      onError(deleteError.message)
    }
  }

  return (
    <section className="attachments-panel" aria-label="Tệp đính kèm">
      <div className="attachments-heading">
        <strong>Tệp đính kèm</strong>
        <button className="attachment-add" type="button" disabled={busy}
          onClick={() => fileInput.current?.click()}>
          {busy ? 'Đang tải…' : '+ Thêm tệp'}
        </button>
        <input ref={fileInput} className="attachment-input" type="file"
          accept=".pdf,.txt,.md,.png,.jpg,.jpeg,application/pdf,text/plain,text/markdown,image/png,image/jpeg"
          onChange={uploadFile} disabled={busy} />
      </div>
      {panelError && <p className="attachment-error" role="alert">{panelError}</p>}
      {attachments.length === 0 ? (
        <p className="attachment-empty">Chưa có tệp. Hỗ trợ PDF, TXT, MD, PNG và JPEG; tối đa 10 MiB/tệp.</p>
      ) : (
        <ul className="attachment-list">
          {attachments.map((attachment) => (
            <li key={attachment.attachmentId}>
              <a href={`/api/notes/${noteId}/attachments/${attachment.attachmentId}/download`}>
                {attachment.fileName}
              </a>
              <span>{formatBytes(attachment.sizeBytes)}</span>
              <button type="button" className="icon-button" onClick={() => deleteAttachment(attachment)}
                aria-label={`Xóa tệp ${attachment.fileName}`}>×</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function SharePanel({ noteId, onError }) {
  const [shares, setShares] = useState([])
  const [permission, setPermission] = useState('view')
  const [expiresInHours, setExpiresInHours] = useState(24)
  const [createdUrl, setCreatedUrl] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const loadShares = useCallback(async () => {
    setShares(await request(`/api/notes/${noteId}/shares`))
  }, [noteId])

  useEffect(() => {
    let active = true
    request(`/api/notes/${noteId}/shares`)
      .then((result) => {
        if (active) setShares(result)
      })
      .catch((loadError) => {
        if (active) onError(loadError.message)
      })
    return () => {
      active = false
    }
  }, [noteId, onError])

  async function createShare(event) {
    event.preventDefault()
    setBusy(true)
    setCreatedUrl('')
    setStatus('')
    try {
      const created = await request(`/api/notes/${noteId}/shares`, {
        method: 'POST',
        body: JSON.stringify({ permission, expiresInHours }),
      })
      setCreatedUrl(`${window.location.origin}/share/${created.token}`)
      setStatus(`Link ${created.permission} có hiệu lực đến ${new Date(created.expiresAt).toLocaleString('vi-VN')}.`)
      await loadShares()
    } catch (createError) {
      onError(createError.message)
    } finally {
      setBusy(false)
    }
  }

  async function revokeShare(share) {
    setBusy(true)
    try {
      await request(`/api/notes/${noteId}/shares/${share.shareId}/revoke`, { method: 'POST' })
      setStatus('Đã thu hồi link chia sẻ.')
      await loadShares()
    } catch (revokeError) {
      onError(revokeError.message)
    } finally {
      setBusy(false)
    }
  }

  async function copyCreatedUrl() {
    try {
      await navigator.clipboard.writeText(createdUrl)
      setStatus('Đã sao chép link. Hãy lưu lại; link chỉ được hiển thị khi tạo.')
    } catch {
      onError('Không thể sao chép link trên trình duyệt này. Hãy chọn và sao chép link thủ công.')
    }
  }

  return (
    <section className="share-panel" aria-label="Chia sẻ ghi chú">
      <h3>Chia sẻ qua link</h3>
      <form className="share-create-form" onSubmit={createShare}>
        <label>
          Quyền
          <select value={permission} onChange={(event) => setPermission(event.target.value)} disabled={busy}>
            <option value="view">Chỉ xem</option>
            <option value="edit">Được sửa nội dung</option>
          </select>
        </label>
        <label>
          Hết hạn sau
          <select value={expiresInHours} onChange={(event) => setExpiresInHours(Number(event.target.value))} disabled={busy}>
            <option value={24}>24 giờ</option>
            <option value={168}>7 ngày</option>
            <option value={720}>30 ngày</option>
          </select>
        </label>
        <button className="secondary-button" disabled={busy}>
          {busy ? 'Đang xử lý…' : 'Tạo link'}
        </button>
      </form>
      {createdUrl && (
        <div className="share-created" role="status">
          <p>{status}</p>
          <input aria-label="Link chia sẻ mới" readOnly value={createdUrl} onFocus={(event) => event.target.select()} />
          <button type="button" className="secondary-button" onClick={copyCreatedUrl}>Sao chép</button>
        </div>
      )}
      {!createdUrl && status && <p className="share-status" role="status">{status}</p>}
      {shares.length > 0 && (
        <ul className="share-list">
          {shares.map((share) => {
            const inactive = share.revokedAt || share.isExpired
            return (
              <li key={share.shareId}>
                <span>{share.permission === 'view' ? 'Chỉ xem' : 'Được sửa nội dung'} · hết hạn {new Date(share.expiresAt).toLocaleString('vi-VN')}</span>
                {inactive
                  ? <span className="share-inactive">{share.revokedAt ? 'Đã thu hồi' : 'Đã hết hạn'}</span>
                  : <button type="button" className="delete-action" disabled={busy} onClick={() => revokeShare(share)}>Thu hồi</button>}
              </li>
            )
          })}
        </ul>
      )}
      <p className="share-help">Link chỉ xuất hiện một lần khi tạo. Link sửa yêu cầu người nhận đăng nhập; mọi link có thể thu hồi tại đây.</p>
    </section>
  )
}

function SharedNotePage() {
  const token = window.location.pathname.slice('/share/'.length)
  const [note, setNote] = useState(null)
  const [attachments, setAttachments] = useState([])
  const [authenticated, setAuthenticated] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([
      request(`/api/shared/${encodeURIComponent(token)}`),
      request('/api/auth/me').catch(() => null),
    ]).then(([sharedNote, account]) => {
      if (!active) return
      setNote(sharedNote)
      setTitle(sharedNote.title)
      setContent(sharedNote.content)
      setAuthenticated(Boolean(account))
    }).catch(() => {
      if (active) setError('Link không hợp lệ, đã hết hạn hoặc đã bị thu hồi.')
    })
    return () => {
      active = false
    }
  }, [token])

  useEffect(() => {
    let active = true
    request(`/api/shared/${encodeURIComponent(token)}/attachments`)
      .then((result) => {
        if (active) setAttachments(result)
      })
      .catch(() => {
        if (active) setAttachments([])
      })
    return () => {
      active = false
    }
  }, [token])

  async function saveSharedNote(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const updated = await request(`/api/shared/${encodeURIComponent(token)}/update`, {
        method: 'POST',
        body: JSON.stringify({ title, content }),
      })
      setNote(updated)
    } catch (saveError) {
      setError(saveError.message)
    } finally {
      setBusy(false)
    }
  }

  if (error && !note) {
    return (
      <main className="shared-page">
        <section className="shared-card">
          <div className="brand-mark" aria-hidden="true">S</div>
          <h1>Không thể mở ghi chú</h1>
          <p role="alert">{error}</p>
          <a href="/">Về SecureNotes</a>
        </section>
      </main>
    )
  }

  if (!note) return <div className="loading-screen">Đang mở ghi chú được chia sẻ…</div>

  const canEdit = note.permission === 'edit' && authenticated
  return (
    <main className="shared-page">
      <article className="shared-card">
        <a className="shared-brand" href="/">SecureNotes</a>
        <p className="eyebrow">{note.permission === 'edit' ? 'Ghi chú được chia sẻ · quyền sửa' : 'Ghi chú được chia sẻ · chỉ xem'}</p>
        {canEdit ? (
          <form className="shared-edit-form" onSubmit={saveSharedNote}>
            <label htmlFor="shared-title">Tiêu đề</label>
            <input id="shared-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
            <label htmlFor="shared-content">Nội dung</label>
            <textarea id="shared-content" maxLength={20000} rows={12} value={content}
              onChange={(event) => setContent(event.target.value)} />
            <button className="primary-button" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu nội dung'}</button>
          </form>
        ) : (
          <>
            <h1>{note.title}</h1>
            <p className="shared-content">{note.content || 'Ghi chú này chưa có nội dung.'}</p>
            {note.permission === 'edit' && (
              <p className="share-login-notice">Đăng nhập để sửa nội dung của ghi chú này. <a href="/">Đăng nhập</a>, sau đó quay lại link chia sẻ.</p>
            )}
          </>
        )}
        {error && <p className="notice-error" role="alert">{error}</p>}
        <section className="shared-attachments" aria-label="Tệp đính kèm">
          <h2>Tệp đính kèm</h2>
          {attachments.length === 0
            ? <p>Không có tệp đính kèm.</p>
            : <ul className="attachment-list">{attachments.map((attachment) => (
              <li key={attachment.attachmentId}>
                <a href={`/api/shared/${encodeURIComponent(token)}/attachments/${attachment.attachmentId}/download`}>{attachment.fileName}</a>
                <span>{formatBytes(attachment.sizeBytes)}</span>
              </li>
            ))}</ul>}
        </section>
        <p className="share-expiry">Link hết hạn {new Date(note.expiresAt).toLocaleString('vi-VN')}.</p>
      </article>
    </main>
  )
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function isSafeHttpUrl(value) {
  if (!value) return false
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

function TwoFactorSettings({ onError, role }) {
  const [enabled, setEnabled] = useState(false)
  const [enrollment, setEnrollment] = useState(null)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [code, setCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState([])
  const [status, setStatus] = useState('')
  const [modalError, setModalError] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const result = await request('/api/auth/2fa')
    setEnabled(result.enabled)
  }, [])

  useEffect(() => {
    refresh().catch((loadError) => onError(loadError.message))
  }, [onError, refresh])

  async function beginEnrollment() {
    setBusy(true)
    setStatus('')
    setModalError('')
    try {
      const result = await request('/api/auth/2fa/enroll', { method: 'POST' })
      const qr = await QRCode.toDataURL(result.authenticatorUri, {
        width: 240,
        margin: 4,
        errorCorrectionLevel: 'M',
      })
      setQrDataUrl(qr)
      setEnrollment(result)
    } catch (enrollError) {
      onError(enrollError.message)
    } finally {
      setBusy(false)
    }
  }

  async function enable(event) {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    setModalError('')
    try {
      const result = await request('/api/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: code.trim() }),
      })
      setRecoveryCodes(result.recoveryCodes)
      setEnabled(true)
      setEnrollment(null)
      setQrDataUrl('')
      setCode('')
      setStatus('Lưu các mã dự phòng ở nơi an toàn. Chúng chỉ được hiển thị lần này.')
    } catch (enableError) {
      setModalError(enableError.message)
      onError(enableError.message)
    } finally {
      setBusy(false)
    }
  }

  async function disable(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await request('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ code }),
      })
      setEnabled(false)
      setRecoveryCodes([])
      setCode('')
      setStatus('Đã tắt xác minh hai bước.')
    } catch (disableError) {
      onError(disableError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="security-settings">
      <summary>Xác minh hai bước</summary>
      <p>{enabled ? 'Đang bật bằng ứng dụng TOTP.' : 'Chưa bật.'}</p>
      {status && <p role="status">{status}</p>}
      {recoveryCodes.length > 0 && (
        <div className="recovery-codes">
          <p>Mã dự phòng dùng một lần:</p>
          <ul>{recoveryCodes.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
        </div>
      )}
      {!enabled && !enrollment && (
        <button className="secondary-button" disabled={busy} onClick={beginEnrollment}>
          Thiết lập ứng dụng xác thực
        </button>
      )}
      {enrollment && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) {
            setEnrollment(null)
            setQrDataUrl('')
            setModalError('')
          }
        }}>
          <section className="note-editor totp-modal" role="dialog" aria-modal="true" aria-labelledby="totp-modal-title">
            <div className="editor-heading">
              <div>
                <p className="eyebrow">Xác minh hai bước</p>
                <h2 id="totp-modal-title">Quét mã QR bằng ứng dụng xác thực</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Đóng" onClick={() => {
                setEnrollment(null)
                setQrDataUrl('')
                setModalError('')
              }}>×</button>
            </div>
            <form onSubmit={enable} className="totp-modal-form">
              <p className="totp-modal-hint">
                Mở <strong>Google Authenticator</strong> / <strong>Microsoft Authenticator</strong> → bấm <strong>+</strong> → <strong>Quét mã QR</strong>.
              </p>
              {qrDataUrl && (
                <div className="totp-qr-wrap">
                  <img className="totp-qr-large" src={qrDataUrl} alt="Mã QR thiết lập xác minh hai bước" />
                </div>
              )}
              <div className="totp-manual-box">
                <span>Hoặc nhập khóa thủ công:</span>
                <code>{enrollment.secret}</code>
              </div>
              {modalError && <div className="notice-error" role="alert">{modalError}</div>}
              <label htmlFor="totp-enable-code">Mã xác minh 6 chữ số</label>
              <input id="totp-enable-code" inputMode="numeric" autoComplete="one-time-code" autoFocus
                minLength={6} maxLength={6} pattern="\d{6}" required placeholder="Nhập 6 số từ ứng dụng"
                value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
              <div className="editor-footer">
                <button type="button" className="secondary-button" disabled={busy} onClick={() => {
                  setEnrollment(null)
                  setQrDataUrl('')
                  setModalError('')
                }}>Hủy</button>
                <button className="primary-button" disabled={busy}>{busy ? 'Đang bật…' : 'Bật xác minh'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
      {enabled && (
        role === 'admin' ? (
          <p>Bắt buộc duy trì 2FA đối với tài khoản quản trị.</p>
        ) : (
          <form className="security-form" onSubmit={disable}>
            <label htmlFor="totp-disable-code">Mã xác minh để tắt</label>
            <input id="totp-disable-code" autoComplete="one-time-code" minLength={6} maxLength={32}
              required value={code} onChange={(event) => setCode(event.target.value)} />
            <button className="secondary-button" disabled={busy}>Tắt xác minh</button>
          </form>
        )
      )}
    </details>
  )
}

const auditActionMeta = {
  google_login: { label: 'Đăng nhập Google', tone: 'success' },
  google_login_failed: { label: 'Đăng nhập Google thất bại', tone: 'danger' },
  google_two_factor_required: { label: 'Yêu cầu xác minh 2FA', tone: 'warn' },
  two_factor_enabled: { label: 'Đã bật 2FA', tone: 'success' },
  two_factor_disabled: { label: 'Đã tắt 2FA', tone: 'neutral' },
  two_factor_disable_failed: { label: 'Tắt 2FA thất bại', tone: 'danger' },
  two_factor_login_failed: { label: 'Sai mã 2FA', tone: 'danger' },
  two_factor_challenge_created: { label: 'Tạo thử thách 2FA', tone: 'warn' },
  admin_role_granted: { label: 'Cấp quyền Admin', tone: 'info' },
  admin_user_locked: { label: 'Admin khóa tài khoản', tone: 'danger' },
  admin_user_unlocked: { label: 'Admin mở khóa', tone: 'success' },
  admin_sessions_revoked: { label: 'Admin buộc đăng xuất', tone: 'warn' },
  admin_share_revoked: { label: 'Admin thu hồi link', tone: 'warn' },
  attachment_upload: { label: 'Tải lên tệp', tone: 'info' },
  attachment_uploaded: { label: 'Tải lên tệp', tone: 'info' },
  attachment_download: { label: 'Tải xuống tệp', tone: 'neutral' },
  attachment_delete: { label: 'Xóa tệp', tone: 'neutral' },
  attachment_deleted: { label: 'Xóa tệp', tone: 'neutral' },
  share_create: { label: 'Tạo link chia sẻ', tone: 'info' },
  share_created: { label: 'Tạo link chia sẻ', tone: 'info' },
  share_access: { label: 'Xem ghi chú chia sẻ', tone: 'neutral' },
  share_edit: { label: 'Sửa ghi chú chia sẻ', tone: 'warn' },
  share_revoke: { label: 'Thu hồi link chia sẻ', tone: 'neutral' },
  share_revoked: { label: 'Thu hồi link chia sẻ', tone: 'neutral' },
  ownership_violation: { label: 'Vi phạm quyền sở hữu (IDOR)', tone: 'danger' },
  csrf_violation: { label: 'Vi phạm CSRF', tone: 'danger' },
  origin_violation: { label: 'Vi phạm Origin', tone: 'danger' },
}

function formatDeviceSummary(userAgent) {
  if (!userAgent) return ''
  let browser = userAgent
  if (userAgent.includes('Edg/')) browser = 'Edge'
  else if (userAgent.includes('OPR/') || userAgent.includes('Opera')) browser = 'Opera'
  else if (userAgent.includes('Chrome/')) browser = 'Chrome'
  else if (userAgent.includes('Firefox/')) browser = 'Firefox'
  else if (userAgent.includes('Safari/') && !userAgent.includes('Chrome/')) browser = 'Safari'
  else if (userAgent.toLowerCase().includes('curl') || userAgent.toLowerCase().includes('node')) return 'API / Script'

  let os = ''
  if (userAgent.includes('Windows')) os = 'Windows'
  else if (userAgent.includes('Mac OS')) os = 'macOS'
  else if (userAgent.includes('Android')) os = 'Android'
  else if (userAgent.includes('iPhone') || userAgent.includes('iPad')) os = 'iOS'
  else if (userAgent.includes('Linux')) os = 'Linux'

  return os ? `${browser} · ${os}` : browser
}

function AdminPanel({ onError }) {
  const [users, setUsers] = useState([])
  const [auditEntries, setAuditEntries] = useState([])
  const [shares, setShares] = useState([])
  const [auditFilter, setAuditFilter] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [userRows, auditRows, shareRows] = await Promise.all([
      request('/api/console-4d91/users'),
      request('/api/console-4d91/audit'),
      request('/api/console-4d91/shares'),
    ])
    setUsers(userRows)
    setAuditEntries(auditRows)
    setShares(shareRows)
  }, [])

  useEffect(() => {
    load().catch((loadError) => onError(loadError.message))
  }, [load, onError])

  async function act(path, description) {
    setBusy(true)
    try {
      await request(path, { method: 'POST' })
      await load()
    } catch (actionError) {
      onError(actionError.message)
    } finally {
      setBusy(false)
    }
    if (description) onError('')
  }

  const filteredAudit = useMemo(() => {
    const q = auditFilter.trim().toLowerCase()
    if (!q) return auditEntries
    return auditEntries.filter((entry) => {
      const meta = auditActionMeta[entry.action]
      const hay = `${entry.email ?? ''} ${entry.action} ${meta?.label ?? ''} ${entry.ipAddress ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [auditEntries, auditFilter])

  return (
    <section className="admin-panel" aria-label="Quản trị hệ thống">
      <section>
        <div className="admin-section-header">
          <h2>Tài khoản ({users.length})</h2>
          <button type="button" className="secondary-button admin-refresh" disabled={busy} onClick={() => load().catch((e) => onError(e.message))}>
            ↻ Làm mới
          </button>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Email</th><th>Vai trò</th><th>Trạng thái</th><th>2FA</th><th>Thao tác</th></tr></thead>
            <tbody>{users.map((user) => (
              <tr key={user.userId}>
                <td>{user.email}</td>
                <td><span className={`audit-badge ${user.role === 'admin' ? 'info' : 'neutral'}`}>{user.role === 'admin' ? 'Quản trị' : 'Người dùng'}</span></td>
                <td><span className={`audit-badge ${user.isDisabled ? 'danger' : 'success'}`}>{user.isDisabled ? 'Đã khóa' : 'Hoạt động'}</span></td>
                <td><span className={`audit-badge ${user.twoFactorEnabled ? 'success' : 'neutral'}`}>{user.twoFactorEnabled ? 'Đang bật' : 'Chưa bật'}</span></td>
                <td className="admin-actions">
                  <button disabled={busy} onClick={() => act(
                    `/api/console-4d91/users/${user.userId}/${user.isDisabled ? 'unlock' : 'lock'}`,
                    'user')}>{user.isDisabled ? 'Mở khóa' : 'Khóa'}</button>
                  <button disabled={busy || user.isDisabled} onClick={() => act(
                    `/api/console-4d91/users/${user.userId}/sessions/revoke`,
                    'sessions')}>Buộc đăng xuất</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Link chia sẻ ({shares.length})</h2>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Chủ sở hữu</th><th>Ghi chú</th><th>Quyền</th><th>Hết hạn</th><th>Trạng thái</th><th></th></tr></thead>
            <tbody>{shares.length === 0 ? (
              <tr><td colSpan={6} className="admin-empty-cell">Chưa có link chia sẻ nào.</td></tr>
            ) : shares.map((share) => (
              <tr key={share.shareId}>
                <td>{share.email}</td>
                <td><code title={share.noteId}>{share.noteId.slice(0, 8)}…</code></td>
                <td>{share.permission === 'edit' ? 'Được sửa' : 'Chỉ xem'}</td>
                <td>{new Date(share.expiresAt).toLocaleString('vi-VN')}</td>
                <td><span className={`audit-badge ${share.revokedAt ? 'danger' : 'success'}`}>{share.revokedAt ? 'Đã thu hồi' : 'Đang hoạt động'}</span></td>
                <td>{!share.revokedAt && <button disabled={busy}
                  onClick={() => act(`/api/console-4d91/shares/${share.shareId}/revoke`, 'share')}>Thu hồi</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <section>
        <div className="admin-section-header">
          <h2>Nhật ký kiểm toán ({filteredAudit.length})</h2>
          <input
            type="search"
            className="admin-filter-input"
            placeholder="Lọc theo email, hành động, IP…"
            value={auditFilter}
            onChange={(event) => setAuditFilter(event.target.value)}
            aria-label="Lọc nhật ký kiểm toán"
          />
        </div>
        <div className="admin-table-wrap admin-audit-scroll">
          <table className="admin-table">
            <thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Hành động</th><th>Nguồn truy cập</th></tr></thead>
            <tbody>{filteredAudit.length === 0 ? (
              <tr><td colSpan={4} className="admin-empty-cell">Không có dòng nhật ký phù hợp.</td></tr>
            ) : filteredAudit.map((entry) => {
              const meta = auditActionMeta[entry.action] ?? { label: entry.action, tone: 'neutral' }
              const device = formatDeviceSummary(entry.userAgent)
              return (
                <tr key={entry.auditLogId}>
                  <td className="audit-time">{new Date(entry.createdAt).toLocaleString('vi-VN')}</td>
                  <td>{entry.email ?? entry.userId ?? 'Khách / Chưa đăng nhập'}</td>
                  <td><span className={`audit-badge ${meta.tone}`} title={entry.action}>{meta.label}</span></td>
                  <td title={entry.userAgent ?? ''}>
                    {!device && !entry.ipAddress ? (
                      <span className="audit-source-system">Hệ thống / CSDL</span>
                    ) : (
                      <span className="audit-source">
                        {device && <span>{device}</span>}
                        {entry.ipAddress && <code className="audit-ip-tag">{entry.ipAddress}</code>}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      </section>
    </section>
  )
}

function WorkspaceApp() {
  const [account, setAccount] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState(() => (
    googleAuthErrors[new URLSearchParams(window.location.search).get('authError')] ?? ''
  ))
  const [authStatus, setAuthStatus] = useState(() => (
    googleAuthStatuses[new URLSearchParams(window.location.search).get('authStatus')] ?? ''
  ))
  const [notes, setNotes] = useState([])
  const [categories, setCategories] = useState([])
  const [categoryId, setCategoryId] = useState('')
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState(null)
  const [categoryName, setCategoryName] = useState('')
  const [expandedNote, setExpandedNote] = useState(null)
  const [error, setError] = useState('')
  const [editorError, setEditorError] = useState('')
  const [busy, setBusy] = useState(false)
  const [twoFactorPending, setTwoFactorPending] = useState(
    () => new URLSearchParams(window.location.search).get('authStatus') === 'two_factor_required',
  )
  const [twoFactorCode, setTwoFactorCode] = useState('')
  const [adminMode, setAdminMode] = useState(false)
  const searchInputRef = useRef(null)

  useEffect(() => {
    function handleKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && account && !adminMode) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      } else if (event.key === 'Escape' && editor && !busy) {
        setEditor(null)
        setEditorError('')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [account, adminMode, editor, busy])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('authError') && !url.searchParams.has('authStatus')) return
    url.searchParams.delete('authError')
    url.searchParams.delete('authStatus')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const loadWorkspace = useCallback(async () => {
    const [noteRows, categoryRows] = await Promise.all([
      request(`/api/notes?search=${encodeURIComponent(search)}${categoryId ? `&categoryId=${categoryId}` : ''}`),
      request('/api/categories'),
    ])
    setNotes(noteRows)
    setCategories(categoryRows)
  }, [categoryId, search])

  useEffect(() => {
    let active = true
    request('/api/auth/me')
      .then((me) => {
        if (active) setAccount(me)
      })
      .catch(() => {
        if (active) {
          setAccount(null)
          setAuthError('Không thể kết nối tới API. Hãy kiểm tra Docker Compose và thử tải lại trang.')
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!account) return
    loadWorkspace().catch((loadError) => setError(loadError.message))
  }, [account, loadWorkspace])

  const visibleNotes = useMemo(
    () => notes.filter((note) => !note.parentId || search),
    [notes, search],
  )

  async function logout() {
    setError('')
    try {
      await request('/api/auth/logout', { method: 'POST' })
      setAccount(null)
      setAdminMode(false)
      setNotes([])
      setCategories([])
      setCategoryId('')
      setSearch('')
      setExpandedNote(null)
      setEditor(null)
      setEditorError('')
      setCategoryName('')
      setAuthError('')
      setAuthStatus('')
    } catch (logoutError) {
      setError(logoutError.message)
    }
  }

  async function submitTwoFactor(event) {
    event.preventDefault()
    setBusy(true)
    setAuthError('')
    try {
      const me = await request('/api/auth/2fa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: twoFactorCode }),
      })
      setAccount(me)
      setTwoFactorPending(false)
      setTwoFactorCode('')
      setAuthStatus('')
    } catch (verifyError) {
      setAuthError(verifyError.message)
    } finally {
      setBusy(false)
    }
  }

  async function saveNote(event) {
    event.preventDefault()
    setBusy(true)
    setEditorError('')
    setError('')
    const rawUrl = editor.sourceUrl?.trim()
    const cleanedUrl = (!rawUrl || rawUrl === 'https://' || rawUrl === 'http://')
      ? null
      : (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl}`)
    const value = {
      ...editor,
      title: editor.title?.trim() || '',
      content: editor.content ?? '',
      categoryId: editor.categoryId || null,
      parentId: editor.parentId || null,
      sourceUrl: cleanedUrl,
    }
    try {
      await request(editor.noteId ? `/api/notes/${editor.noteId}/update` : '/api/notes', {
        method: 'POST',
        body: JSON.stringify(value),
      })
      setEditor(null)
      setEditorError('')
      await loadWorkspace()
    } catch (saveError) {
      setEditorError(saveError.message)
    } finally {
      setBusy(false)
    }
  }

  async function removeNote(note) {
    if (!window.confirm(`Xóa ghi chú “${note.title}”?`)) return
    try {
      await request(`/api/notes/${note.noteId}/delete`, { method: 'POST' })
      await loadWorkspace()
    } catch (removeError) {
      setError(removeError.message)
    }
  }

  async function togglePin(note) {
    try {
      await request(`/api/notes/${note.noteId}/update`, {
        method: 'POST',
        body: JSON.stringify({ ...note, isPinned: !note.isPinned }),
      })
      await loadWorkspace()
    } catch (updateError) {
      setError(updateError.message)
    }
  }

  async function addCategory(event) {
    event.preventDefault()
    if (!categoryName.trim()) return
    try {
      await request('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name: categoryName }),
      })
      setCategoryName('')
      await loadWorkspace()
    } catch (categoryError) {
      setError(categoryError.message)
    }
  }

  async function removeCategory(category) {
    if (!window.confirm(`Xóa danh mục “${category.name}”?`)) return
    try {
      await request(`/api/categories/${category.categoryId}/delete`, { method: 'POST' })
      if (categoryId === category.categoryId) setCategoryId('')
      await loadWorkspace()
    } catch (categoryError) {
      setError(categoryError.message)
    }
  }

  async function renameCategory(category) {
    const name = window.prompt('Tên danh mục mới', category.name)
    if (name === null || !name.trim()) return
    try {
      await request(`/api/categories/${category.categoryId}/update`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      })
      await loadWorkspace()
    } catch (categoryError) {
      setError(categoryError.message)
    }
  }

  function openNoteTab(note, tab = 'attachments') {
    if (expandedNote?.noteId === note.noteId && expandedNote?.tab === tab) {
      setExpandedNote(null)
      return
    }
    setExpandedNote({ noteId: note.noteId, tab })
  }

  async function dropNote(targetId) {
    const draggedId = window.sessionStorage.getItem('securenotes-dragged')
    if (!draggedId || draggedId === targetId) return
    const ordered = [...visibleNotes]
    const from = ordered.findIndex((note) => note.noteId === draggedId)
    const to = ordered.findIndex((note) => note.noteId === targetId)
    if (from < 0 || to < 0) return
    const [moved] = ordered.splice(from, 1)
    ordered.splice(to, 0, moved)
    setNotes((current) => {
      const next = new Map(ordered.map((note, index) => [note.noteId, { ...note, position: index }]))
      return current.map((note) => next.get(note.noteId) ?? note)
    })
    window.sessionStorage.removeItem('securenotes-dragged')
    try {
      await Promise.all(ordered.map((note, position) => request(`/api/notes/${note.noteId}/update`, {
        method: 'POST',
        body: JSON.stringify({ ...note, position }),
      })))
    } catch (dragError) {
      setError(dragError.message)
      await loadWorkspace()
    }
  }

  if (authLoading) {
    return <main className="loading-screen" role="status">Đang tải SecureNotes…</main>
  }

  if (!account) {
    return (
      <main className="auth-page">
        <section className={`auth-card ${twoFactorPending ? 'is-two-factor' : ''}`}>
          <div className="brand-mark" aria-hidden="true">S</div>
          <h1>{twoFactorPending ? 'Xác minh hai bước' : 'SecureNotes'}</h1>
          <p className="auth-copy">{twoFactorPending
            ? 'Nhập mã 6 chữ số trong ứng dụng xác thực hoặc mã dự phòng.'
            : 'Đăng nhập bằng tài khoản Google để truy cập ghi chú.'}</p>
          {twoFactorPending ? (
            <form onSubmit={submitTwoFactor} className="auth-form">
              <label htmlFor="two-factor-code">Mã xác minh hoặc mã dự phòng</label>
              <input id="two-factor-code" autoComplete="one-time-code" autoFocus required maxLength={32}
                value={twoFactorCode} onChange={(event) => setTwoFactorCode(event.target.value)} />
              {authError && <p className="form-error" role="alert">{authError}</p>}
              <button className="primary-button auth-submit" disabled={busy}>
                {busy ? 'Đang xác minh…' : 'Xác minh'}
              </button>
              <button type="button" className="text-button" onClick={() => {
                setTwoFactorPending(false)
                setTwoFactorCode('')
                setAuthError('')
                setAuthStatus('')
              }}>Hủy và đăng nhập lại</button>
            </form>
          ) : (
            <div className="auth-form">
              {authError && <p className="form-error" role="alert">{authError}</p>}
              <a className="google-login-button" href="/api/auth/google?returnUrl=%2F">
                <svg className="google-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                <span>Đăng nhập bằng Google</span>
              </a>
            </div>
          )}
          {authStatus && <p className="notice-success" role="status">{googleAuthStatuses[authStatus] ?? authStatus}</p>}
        </section>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="SecureNotes trang chủ">
          <span className="brand-mark">S</span><span>SecureNotes</span>
        </a>
        <div className="sidebar-section">
          <p className="sidebar-label">Không gian</p>
          <button className={`nav-item ${!adminMode && !categoryId ? 'active' : ''}`}
            onClick={() => { setAdminMode(false); setCategoryId('') }}>
            <span aria-hidden="true">▦</span> Tất cả ghi chú <span className="nav-count">{notes.length}</span>
          </button>
          {account.role === 'admin' && (
            <button className={`nav-item ${adminMode ? 'active' : ''}`}
              onClick={() => setAdminMode((current) => !current)}>
              <span aria-hidden="true">⚙</span> Quản trị hệ thống
            </button>
          )}
        </div>
        <div className="sidebar-section categories-section">
          <div className="sidebar-heading">
            <p className="sidebar-label">Danh mục</p>
            <button className="icon-button sidebar-add" aria-label="Thêm danh mục"
              onClick={() => document.getElementById('new-category')?.focus()}>+</button>
          </div>
          {categories.map((category) => (
            <div className="category-row" key={category.categoryId}>
              <button className={`nav-item ${!adminMode && categoryId === category.categoryId ? 'active' : ''}`}
                onClick={() => { setAdminMode(false); setCategoryId(category.categoryId) }}>
                <span className="category-dot" aria-hidden="true" />{category.name}
                <span className="nav-count">{category.noteCount}</span>
              </button>
              <button className="icon-button category-edit" aria-label={`Đổi tên ${category.name}`}
                onClick={() => renameCategory(category)}>✎</button>
              <button className="icon-button category-delete" aria-label={`Xóa ${category.name}`}
                onClick={() => removeCategory(category)}>×</button>
            </div>
          ))}
          <form className="category-form" onSubmit={addCategory}>
            <input id="new-category" aria-label="Tên danh mục mới" placeholder="+ Danh mục mới"
              maxLength={100} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} />
            {categoryName.trim() && <button className="icon-button" aria-label="Tạo danh mục">↵</button>}
          </form>
        </div>
        <div className="sidebar-bottom">
          <TwoFactorSettings onError={setError} role={account.role} />
          <span className="avatar">{account.email[0]?.toUpperCase()}</span>
          <span className="account-email" title={account.email}>{account.email}</span>
          <button className="icon-button logout-button" onClick={logout} aria-label="Đăng xuất" title="Đăng xuất">↗</button>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">{adminMode ? 'Quản trị hệ thống' : 'Ghi chú của bạn'}</p>
            <h1>{adminMode ? 'Bảng quản trị' : categoryId ? categories.find((category) => category.categoryId === categoryId)?.name : 'Tất cả ghi chú'}</h1>
          </div>
          {!adminMode && <button className="primary-button create-button" onClick={() => setEditor(blankNote(categoryId))}>
            <span aria-hidden="true">+</span> Ghi chú mới
          </button>}
        </header>

        {!adminMode && <section className="toolbar" aria-label="Tìm và lọc ghi chú">
          <label className="search-box">
            <span aria-hidden="true">⌕</span>
            <input ref={searchInputRef} type="search" placeholder="Tìm kiếm ghi chú…" value={search}
              onChange={(event) => setSearch(event.target.value)} aria-label="Tìm kiếm ghi chú" />
          </label>
          <span className="result-count">{visibleNotes.length} ghi chú</span>
        </section>}

        {error && <div className="notice-error" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Đóng">×</button></div>}
        {!adminMode && authError && <div className="notice-error" role="alert"><span>{authError}</span><button onClick={() => setAuthError('')} aria-label="Đóng">×</button></div>}
        {!adminMode && authStatus && <div className="notice-success" role="status"><span>{googleAuthStatuses[authStatus] ?? authStatus}</span><button onClick={() => setAuthStatus('')} aria-label="Đóng">×</button></div>}

        {adminMode ? (
          <AdminPanel onError={setError} />
        ) : visibleNotes.length === 0 ? (
          <section className="empty-state">
            <div className="empty-icon" aria-hidden="true">✦</div>
            <h2>{search ? 'Không tìm thấy ghi chú' : 'Bắt đầu với ghi chú đầu tiên'}</h2>
            <p>{search ? 'Thử từ khóa khác hoặc bỏ bộ lọc danh mục.' : 'Lưu nhanh một ý tưởng để bạn không bỏ lỡ.'}</p>
            {!search && <button className="primary-button" onClick={() => setEditor(blankNote(categoryId))}>Tạo ghi chú</button>}
          </section>
        ) : (
          <section className="notes-grid" aria-label="Danh sách ghi chú">
            {visibleNotes.map((note) => (
              <article className={`note-card ${note.isPinned ? 'pinned' : ''}`} key={note.noteId}
                style={{ '--note-color': note.color }} draggable={!search && !categoryId}
                onDragStart={() => {
                  if (!search && !categoryId) window.sessionStorage.setItem('securenotes-dragged', note.noteId)
                }}
                onDragOver={(event) => {
                  if (!search && !categoryId) event.preventDefault()
                }}
                onDrop={() => {
                  if (!search && !categoryId) dropNote(note.noteId)
                }}>
                <div className="note-card-top">
                  <span className="note-category">{note.categoryName ?? 'Chưa phân loại'}</span>
                  <button className={`icon-button pin-button ${note.isPinned ? 'is-pinned' : ''}`}
                    onClick={() => togglePin(note)} aria-label={note.isPinned ? 'Bỏ ghim' : 'Ghim ghi chú'}
                    title={note.isPinned ? 'Bỏ ghim' : 'Ghim'}>⌑</button>
                </div>
                <button className="note-content-button" onClick={() => { setEditor({ ...note }); setEditorError(''); }} aria-label="Xem và chỉnh sửa ghi chú">
                  <h2>{note.title}</h2>
                  <p className="note-excerpt">{note.content || 'Chưa có nội dung.'}</p>
                </button>
                {isSafeHttpUrl(note.sourceUrl) && (
                  <a className="source-link" href={note.sourceUrl} target="_blank" rel="noopener noreferrer">
                    ↗ {new URL(note.sourceUrl).hostname}
                  </a>
                )}
                <div className="note-meta">
                  <span className="importance" aria-label={`Mức độ ưu tiên ${note.importance}`}>
                    {'●'.repeat(note.importance)}<span>{'○'.repeat(4 - note.importance)}</span>
                  </span>
                  <span>{new Date(note.updatedAt).toLocaleDateString('vi-VN')}</span>
                </div>
                {(() => {
                  const activeTab = expandedNote?.noteId === note.noteId ? expandedNote.tab : null
                  return (
                    <>
                      <div className="note-tools" role="tablist" aria-label="Công cụ ghi chú">
                        <button type="button" role="tab" aria-selected={activeTab === 'attachments'}
                          className={`note-tool-tab ${activeTab === 'attachments' ? 'active' : ''}`}
                          onClick={() => openNoteTab(note, 'attachments')}>
                          📎 Tệp
                        </button>
                        <button type="button" role="tab" aria-selected={activeTab === 'share'}
                          className={`note-tool-tab ${activeTab === 'share' ? 'active' : ''}`}
                          onClick={() => openNoteTab(note, 'share')}>
                          🔗 Chia sẻ
                        </button>
                      </div>
                      {activeTab && (
                        <div className="items-panel">
                          {activeTab === 'attachments' && (
                            <AttachmentPanel noteId={note.noteId} onError={setError} />
                          )}
                          {activeTab === 'share' && (
                            <SharePanel noteId={note.noteId} onError={setError} />
                          )}
                        </div>
                      )}
                    </>
                  )
                })()}
                <div className="note-actions">
                  <button onClick={() => setEditor({ ...note })}>Chỉnh sửa</button>
                  <button className="delete-action" onClick={() => removeNote(note)}>Xóa</button>
                </div>
              </article>
            ))}
          </section>
        )}
      </main>

      {editor && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            setEditor(null)
            setEditorError('')
          }
        }}>
          <section className="note-editor" role="dialog" aria-modal="true" aria-labelledby="editor-title">
            <div className="editor-heading">
              <div><p className="eyebrow">{editor.noteId ? 'Chỉnh sửa' : 'Ghi chú mới'}</p><h2 id="editor-title">{editor.noteId ? 'Cập nhật ghi chú' : 'Tạo ghi chú'}</h2></div>
              <button className="icon-button" onClick={() => { setEditor(null); setEditorError(''); }} aria-label="Đóng">×</button>
            </div>
            <form onSubmit={saveNote}>
              {editorError && <div className="notice-error" role="alert" style={{ marginBottom: '1rem' }}>{editorError}</div>}
              <label htmlFor="note-title">Tiêu đề</label>
              <input id="note-title" required maxLength={200} value={editor.title}
                onChange={(event) => setEditor({ ...editor, title: event.target.value })} autoFocus />
              <label htmlFor="note-content">Nội dung</label>
              <textarea id="note-content" required maxLength={20000} rows={7} value={editor.content}
                onChange={(event) => setEditor({ ...editor, content: event.target.value })} placeholder="Nhập nội dung ghi chú…" />
              <div className="editor-columns">
                <div><label htmlFor="note-category">Danh mục</label>
                  <select id="note-category" value={editor.categoryId ?? ''}
                    onChange={(event) => setEditor({ ...editor, categoryId: event.target.value })}>
                    <option value="">Chưa phân loại</option>
                    {categories.map((category) => <option key={category.categoryId} value={category.categoryId}>{category.name}</option>)}
                  </select>
                </div>
                <div><label htmlFor="note-importance">Ưu tiên</label>
                  <select id="note-importance" value={editor.importance}
                    onChange={(event) => setEditor({ ...editor, importance: Number(event.target.value) })}>
                    {[0, 1, 2, 3, 4].map((level) => <option key={level} value={level}>{level === 0 ? 'Không' : 'Mức ' + level}</option>)}
                  </select>
                </div>
              </div>
              <label htmlFor="note-url">URL nguồn (Tùy chọn)</label>
              <input id="note-url" type="text" maxLength={2048} value={editor.sourceUrl ?? ''}
                onChange={(event) => setEditor({ ...editor, sourceUrl: event.target.value })} placeholder="https:// (không bắt buộc)" />
              <fieldset className="color-picker">
                <legend>Màu thẻ</legend>
                {colors.map((color) => (
                  <button type="button" className={`color-swatch ${editor.color === color ? 'selected' : ''}`}
                    key={color} style={{ backgroundColor: color }} onClick={() => setEditor({ ...editor, color })}
                    aria-label={`Chọn màu ${color}`} aria-pressed={editor.color === color} />
                ))}
              </fieldset>
              <label className="checkbox-label"><input type="checkbox" checked={editor.isPinned}
                onChange={(event) => setEditor({ ...editor, isPinned: event.target.checked })} /> Ghim ghi chú</label>
              <div className="editor-footer">
                <button type="button" className="secondary-button" onClick={() => { setEditor(null); setEditorError(''); }}>Hủy</button>
                <button className="primary-button" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu ghi chú'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

function App() {
  if (window.location.pathname.startsWith('/share/')) {
    return <SharedNotePage />
  }

  return <WorkspaceApp />
}

function blankNote(categoryId = '') {
  return {
    title: '',
    content: '',
    categoryId,
    parentId: null,
    sourceUrl: '',
    color: colors[0],
    importance: 0,
    isPinned: false,
    position: 0,
  }
}

export default App
