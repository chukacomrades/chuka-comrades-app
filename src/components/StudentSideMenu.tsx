import { BookOpen, Briefcase, Building2, ExternalLink, GraduationCap, Home, MessageCircle } from 'lucide-react'
import './StudentSideMenu.css'

export default function StudentSideMenu({ active }: { active: 'home' | 'library' | 'attachment' }) {
  const items = [
    { key: 'home', label: 'Home', href: '#/my-class', icon: Home },
    { key: 'library', label: 'Library', href: '#/labs', icon: BookOpen },
    { key: 'attachment', label: 'Attachment', href: '#/attachment', icon: Briefcase },
    { key: 'hostel', label: 'Hostel', href: '#/hostel', icon: Building2 },
    { key: 'chat', label: 'Chuka Chat', href: '#/chat', icon: MessageCircle },
  ] as const
  return <nav className="student-side-menu" aria-label="Student menu">
    {items.map(({ key, label, href, icon: Icon }) => <a key={key} href={href} aria-current={active === key ? 'page' : undefined}><Icon size={18} /> {label}</a>)}
    <a href="https://portal.chuka.ac.ke/" target="_blank" rel="noopener noreferrer"><GraduationCap size={18} /> Student Portal <ExternalLink size={13} /></a>
  </nav>
}
