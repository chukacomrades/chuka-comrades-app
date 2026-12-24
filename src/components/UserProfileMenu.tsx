import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  EmailAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
type AccountRole = 'student' | 'landlord' | 'manager' | 'admin';
import { auth, googleProvider } from '../lib/firebase';
import { supabase, supabaseReady } from '../lib/supabase';

type Props = { user: User; role: AccountRole; onSignOut: () => void };

function fileExtension(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  return extension && /^[a-z0-9]{1,8}$/.test(extension) ? extension : 'jpg';
}

function EmailIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 6.5h17v11h-17z"/><path d="m4 7 8 6 8-6"/></svg>;
}

type PasswordInputProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  visible: boolean;
  onToggle: () => void;
  required?: boolean;
  minLength?: number;
};

function PasswordInput({ label, value, onChange, autoComplete, visible, onToggle, required = true, minLength }: PasswordInputProps) {
  return <label className="auth-field">{label}<span className="password-input-wrap"><input type={visible ? 'text' : 'password'} autoComplete={autoComplete} minLength={minLength} value={value} onChange={(event) => onChange(event.target.value)} required={required} /><button type="button" className="password-toggle" aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={visible} onClick={onToggle}>{visible ? 'Hide' : 'Show'}</button></span></label>;
}

export default function UserProfileMenu({ user, role, onSignOut }: Props) {
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState(user.displayName ?? '');
  const [avatarPath, setAvatarPath] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(user.photoURL ?? '');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const previewRef = useRef('');
  const hasPassword = user.providerData.some((provider) => provider.providerId === 'password');
  const hasGoogle = user.providerData.some((provider) => provider.providerId === 'google.com');

  useEffect(() => {
    const client = supabase;
    if (!supabaseReady || !client) return;
    void client.from('user_profiles').select('display_name, avatar_path').eq('user_id', user.uid).maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        if (data.display_name) setDisplayName(data.display_name);
        if (data.avatar_path) {
          setAvatarPath(data.avatar_path);
          const { data: publicUrl } = client.storage.from('user-avatars').getPublicUrl(data.avatar_path);
          setAvatarUrl(publicUrl.publicUrl);
        }
      });
  }, [user.uid]);

  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);

  const pickAvatar = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { setProfileError('Choose an image file for your profile picture.'); return; }
    if (file.size > 5 * 1024 * 1024) { setProfileError('Profile images must be 5 MB or smaller.'); return; }
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = URL.createObjectURL(file);
    setAvatarFile(file);
    setAvatarUrl(previewRef.current);
    setProfileError('');
    setProfileMessage('');
  };

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingProfile(true);
    setProfileError('');
    setProfileMessage('');
    let nextPath = avatarPath;
    try {
      if (!supabaseReady || !supabase) throw new Error('Supabase is not connected, so profile photos cannot be saved yet.');
      if (avatarFile) {
        const path = `${user.uid}/profile-${Date.now()}.${fileExtension(avatarFile)}`;
        const { error: uploadError } = await supabase.storage.from('user-avatars').upload(path, avatarFile, { upsert: false, contentType: avatarFile.type });
        if (uploadError) throw uploadError;
        nextPath = path;
      }
      const nextAvatarUrl = nextPath ? supabase.storage.from('user-avatars').getPublicUrl(nextPath).data.publicUrl : user.photoURL ?? '';
      const nextName = displayName.trim();
      await updateProfile(user, { displayName: nextName, photoURL: nextAvatarUrl || null });
      const { error: saveError } = await supabase.from('user_profiles').upsert({
        user_id: user.uid,
        email: user.email,
        display_name: nextName,
        avatar_path: nextPath || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (saveError) throw saveError;
      if (avatarPath && nextPath && nextPath !== avatarPath) await supabase.storage.from('user-avatars').remove([avatarPath]);
      setAvatarPath(nextPath);
      setAvatarFile(null);
      setAvatarUrl(nextAvatarUrl);
      setProfileMessage('Your profile has been updated.');
    } catch (cause) {
      if (avatarFile && nextPath && nextPath !== avatarPath && supabase) await supabase.storage.from('user-avatars').remove([nextPath]);
      setProfileError(cause instanceof Error ? cause.message : 'Could not update your profile. Try again.');
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    if (newPassword.length < 8) { setPasswordError('Use at least 8 characters for your password.'); return; }
    if (newPassword !== confirmPassword) { setPasswordError('The new passwords do not match.'); return; }
    if (!user.email) { setPasswordError('This account does not have an email address for password sign-in.'); return; }
    if (!auth) { setPasswordError('Firebase Authentication is not configured.'); return; }
    setSavingPassword(true);
    try {
      if (hasPassword) {
        if (!currentPassword) throw new Error('Enter your current password to change it.');
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
        await updatePassword(user, newPassword);
        setPasswordMessage('Your password has been changed.');
      } else if (hasGoogle) {
        await reauthenticateWithPopup(user, googleProvider);
        await linkWithCredential(user, EmailAuthProvider.credential(user.email, newPassword));
        setPasswordMessage('A password has been set for this account. You can sign in with Google or email and password.');
      } else {
        throw new Error('Password setup is not available for this sign-in method.');
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (cause) {
      const code = (cause as { code?: string }).code;
      setPasswordError(code === 'auth/wrong-password' || code === 'auth/invalid-credential'
        ? 'Your current password is incorrect.'
        : cause instanceof Error ? cause.message : 'Could not update your password. Please sign in again and retry.');
    } finally {
      setSavingPassword(false);
    }
  };

  const initials = (displayName || user.email || 'U').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  return <div className="profile-menu-wrap">
    <button className="profile-trigger" type="button" aria-haspopup="dialog" onClick={() => { setOpen(true); setProfileError(''); setPasswordError(''); }}>
      <span className="profile-avatar">{avatarUrl ? <img src={avatarUrl} alt="" /> : <b>{initials}</b>}</span>
      <span className="profile-trigger-copy"><strong>{displayName || user.displayName || 'My profile'}</strong><small>{user.email}</small></span>
    </button>
    {open && <div className="modal-layer profile-modal-layer" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
      <section className="auth-dialog profile-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-settings-title">
        <button className="dialog-close" type="button" aria-label="Close profile" onClick={() => setOpen(false)}>×</button>
        <div className="profile-settings-heading"><span className="profile-avatar profile-avatar-large">{avatarUrl ? <img src={avatarUrl} alt="Profile" /> : <b>{initials}</b>}</span><div><span className="eyebrow">ACCOUNT PROFILE</span><h2 id="profile-settings-title">Your profile.</h2></div></div>
        <div className="profile-email-line"><EmailIcon /><span><small>Email address</small><strong>{user.email ?? 'No email address'}</strong></span></div>
        <div className="profile-role-line"><span>Account type</span><strong>{role === 'admin' ? 'Administrator' : role === 'manager' ? 'Accommodation manager' : role === 'landlord' ? 'Landlord' : 'Student'}</strong></div>
        <form className="profile-form" onSubmit={(event) => void saveProfile(event)}>
          <label className="auth-field">Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label>
          <label className="profile-avatar-picker"><span>Profile image</span><small>{avatarFile?.name ?? 'Choose an image (up to 5 MB)'}</small><input type="file" accept="image/*" onChange={pickAvatar} /></label>
          {profileError && <p className="form-error" role="alert">{profileError}</p>}{profileMessage && <p className="profile-success" role="status">{profileMessage}</p>}
          <button className="button button-dark form-submit" disabled={savingProfile}>{savingProfile ? 'Saving profile…' : 'Save profile'} <span>→</span></button>
        </form>
        <details className="password-settings"><summary>{hasPassword ? 'Change password' : 'Set a password'}</summary>
          <form className="profile-form" onSubmit={(event) => void savePassword(event)}>
            {hasPassword && <PasswordInput label="Current password" autoComplete="current-password" value={currentPassword} onChange={setCurrentPassword} visible={showCurrentPassword} onToggle={() => setShowCurrentPassword((visible) => !visible)} />}
            {!hasPassword && hasGoogle && <p className="password-help">We’ll ask you to confirm your Google account before adding email and password sign-in.</p>}
            <PasswordInput label={hasPassword ? 'New password' : 'Password'} autoComplete="new-password" minLength={8} value={newPassword} onChange={setNewPassword} visible={showNewPassword} onToggle={() => setShowNewPassword((visible) => !visible)} />
            <PasswordInput label="Confirm password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={setConfirmPassword} visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((visible) => !visible)} />
            {passwordError && <p className="form-error" role="alert">{passwordError}</p>}{passwordMessage && <p className="profile-success" role="status">{passwordMessage}</p>}
            <button className="button button-green form-submit" disabled={savingPassword}>{savingPassword ? 'Updating password…' : hasPassword ? 'Change password' : 'Set password'} <span>→</span></button>
          </form>
        </details>
        <button className="profile-signout" type="button" onClick={onSignOut}>Sign out</button>
      </section>
    </div>}
  </div>;
}
