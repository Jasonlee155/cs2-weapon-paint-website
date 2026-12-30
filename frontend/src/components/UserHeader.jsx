import React from 'react'
import { apiUrl } from '../lib/api'

export default function UserHeader({ user }) {
  const handleLogout = async () => {
    await fetch(apiUrl('v1/auth/logout'), { method: 'POST', credentials: 'include' })
    window.location.assign('/')
  }

  return (
    <div>
      <img src={user.avatar} alt="Avatar" draggable={false} />
      <span>{user.personaname}</span>
      <button onClick={handleLogout}>Wyloguj</button>
    </div>
  )
}
