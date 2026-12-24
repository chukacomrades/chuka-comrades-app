import { ArrowLeft, GraduationCap } from 'lucide-react'
import type { User } from 'firebase/auth'
import StudentAttachment from '../components/StudentAttachment'
import StudentSideMenu from '../components/StudentSideMenu'
import './MyClass.css'

export default function Attachment({ user }: { user: User | null }) {
  return <main className="class-space">
    <header className="class-space-nav">
      <div className="class-space-brand"><img src={`${import.meta.env.BASE_URL}chukalogo.png`} alt="Chuka University crest" /><span>Chuka Comrades <small>Student dashboard</small></span></div>
      <a className="class-space-back" href="#/my-class"><ArrowLeft size={16} /> Student dashboard</a>
    </header>
    <div className="student-layout">
    <StudentSideMenu active="attachment" />
    <div className="student-layout-content">
    <section className="class-space-hero"><div><span className="class-space-eyebrow">STUDENT SERVICES</span><h1>Attachment</h1><p>Manage your opportunities, weekly logbook and attachment report.</p></div></section>
    {user ? <StudentAttachment key={user.uid} user={user} /> : <section className="class-space-empty"><GraduationCap size={28} /><h2>Sign in to view your attachment</h2><a href="#home">Go to sign in</a></section>}
    </div>
    </div>
  </main>
}
