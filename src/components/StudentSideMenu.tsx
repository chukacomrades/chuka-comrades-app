import { useState } from 'react'
import { BookOpen, Briefcase, Building2, ExternalLink, GraduationCap, Gamepad2, Home, Menu, MessageCircle, X } from 'lucide-react'
import './StudentSideMenu.css'

export default function StudentSideMenu({ active }: { active: 'home' | 'library' | 'attachment' }) {
  const [open, setOpen] = useState(false)
  const items = [
    { key: 'home', label: 'Home', href: '#/my-class', icon: Home },
    { key: 'library', label: 'Library', href: '#/labs', icon: BookOpen },
    { key: 'attachment', label: 'Attachment', href: '#/attachment', icon: Briefcase },
    { key: 'hostel', label: 'Hostel', href: '#/hostel', icon: Building2 },
    { key: 'chat', label: 'Chuka Chat', href: '#/chat', icon: MessageCircle },
    { key: 'gta', label: 'Chuka GTA', href: '#/chuka-city', icon: Gamepad2 },
  ] as const
  const activeItem = items.find(item => item.key === active)
  return <div className="student-menu-wrap">
    <button type="button" className="student-menu-toggle" aria-expanded={open} aria-controls="student-main-menu" onClick={() => setOpen(value => !value)}>
      {open ? <X size={19} /> : <Menu size={19} />} <span>Menu</span>
      <small>{activeItem?.label ?? 'Student services'}</small>
    </button>
    {open && <nav className="student-side-menu" id="student-main-menu" aria-label="Student menu">
      {items.map(({ key, label, href, icon: Icon }) => <a key={key} href={href} aria-current={active === key ? 'page' : undefined} onClick={() => setOpen(false)}><Icon size={18} /> {label}</a>)}
      <a href="https://portal.chuka.ac.ke/" target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}><GraduationCap size={18} /> Student Portal <ExternalLink size={13} /></a>
    </nav>}
  </div>
}
