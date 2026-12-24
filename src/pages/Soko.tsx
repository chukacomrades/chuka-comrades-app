import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { ArrowLeft, CheckCircle2, Clock3, Flag, ImagePlus, LoaderCircle, MapPin, MessageCircle, Package, Phone, Plus, Search, ShieldCheck, ShoppingBag, Trash2, X } from 'lucide-react'
import { supabase, supabaseReady } from '../lib/supabase'
import './Soko.css'

type Product = {
  id: string; seller_user_id: string; seller_name: string; title: string; category: string; description: string
  price_kes: number; quantity: number; condition: string; seller_whatsapp: string; seller_phone: string | null
  seller_location: string; images: string[]; fee_kes: number; payment_reference: string | null
  status: 'awaiting_payment' | 'payment_submitted' | 'active' | 'paused' | 'sold' | 'rejected'
  listing_expires_at: string | null; admin_note: string | null; created_at: string
}
type Props = { user: User | null; onSignIn: () => void; onBack: () => void }
const BASE = import.meta.env.BASE_URL
const ADMIN_WA = '254707245180'
const CATEGORIES = ['Books & notes','Electronics','Clothing & shoes','Hostel essentials','Beauty & personal care','Food & snacks','Sports & gaming','Other']
const money = (n: number) => `KSh ${Number(n || 0).toLocaleString('en-KE')}`
function phoneDigits(value: string) { const d = value.replace(/\D/g, ''); return /^0[17]\d{8}$/.test(d) ? `254${d.slice(1)}` : d }
function whatsapp(value: string, text: string) { return `https://wa.me/${phoneDigits(value)}?text=${encodeURIComponent(text)}` }
function publicImage(file: File, userId: string) {
  return new Promise<string>(async (resolve, reject) => {
    if (!supabase) return reject(new Error('Supabase is not connected.'))
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${userId}/${crypto.randomUUID()}-${safeName}`
    const { error } = await supabase.storage.from('soko-listing-images').upload(path, file, { contentType: file.type, upsert: false })
    if (error) return reject(error)
    const { data } = supabase.storage.from('soko-listing-images').getPublicUrl(path)
    resolve(data.publicUrl)
  })
}

function ProductCard({ product, onOpen, onReport }: { product: Product; onOpen: (product: Product) => void; onReport: (product: Product) => void }) {
  const sold = product.quantity <= 0 || product.status === 'sold'
  const chat = `Hi ${product.seller_name}, I saw your ${product.title} listing on Chuka Soko for ${money(product.price_kes)}. Is it still available?`
  return <article className="soko-product-card">
    <button className="soko-product-image" type="button" onClick={() => onOpen(product)} aria-label={`View ${product.title}`}>
      {product.images[0] ? <img src={product.images[0]} alt={product.title} loading="lazy" /> : <span className="soko-image-placeholder"><ShoppingBag size={28}/><small>No photo</small></span>}
      {sold && <span className="soko-sold">Sold</span>}
      {product.images.length > 1 && <span className="soko-photo-count"><ImagePlus size={12}/> {product.images.length}</span>}
    </button>
    <div className="soko-product-copy"><span className="soko-product-category">{product.category}</span><button className="soko-product-title" onClick={() => onOpen(product)}>{product.title}</button>
      <strong className="soko-price">{money(product.price_kes)}</strong><p>{product.description}</p>
      <div className="soko-product-meta"><span>{product.condition}</span><span><MapPin size={12}/> {product.seller_location}</span></div>
      <span className={`soko-badge ${sold ? 'out' : 'ok'}`}>{sold ? 'Sold' : product.quantity === 1 ? '1 available' : `${product.quantity} available`}</span>
      <div className="soko-seller-contact"><b>{product.seller_name}</b>
        {product.seller_whatsapp && <a className="soko-buy" href={whatsapp(product.seller_whatsapp, chat)} target="_blank" rel="noreferrer"><MessageCircle size={16}/> Chat seller on WhatsApp</a>}
        {product.seller_phone && <a className="soko-call" href={`tel:+${phoneDigits(product.seller_phone)}`}><Phone size={15}/> Call seller <span>+{phoneDigits(product.seller_phone)}</span></a>}
      </div>
      <div className="soko-contact-actions"><small>Payment and pickup are arranged directly with the seller.</small><button className="soko-report" onClick={() => onReport(product)} title="Report listing"><Flag size={14}/></button></div>
    </div>
  </article>
}

function ListingForm({ user, existing, onSaved, onCancel }: { user: User; existing?: Product; onSaved: () => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState(existing?.title || '')
  const [category, setCategory] = useState(existing?.category || CATEGORIES[0])
  const [description, setDescription] = useState(existing?.description || '')
  const [price, setPrice] = useState(String(existing?.price_kes || ''))
  const [quantity, setQuantity] = useState(String(existing?.quantity ?? 1))
  const [condition, setCondition] = useState(existing?.condition || 'Good')
  const [sellerName, setSellerName] = useState(existing?.seller_name || user.displayName || '')
  const [sellerWhatsapp, setSellerWhatsapp] = useState(existing?.seller_whatsapp || '')
  const [sellerPhone, setSellerPhone] = useState(existing?.seller_phone || '')
  const [location, setLocation] = useState(existing?.seller_location || '')
  const [images, setImages] = useState(existing?.images || [])
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fee = Math.ceil((Number(price) || 0) / 10)
  const lockedPrice = Boolean(existing && ['active','paused','sold'].includes(existing.status))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) { setError('Supabase is not connected.'); return }
    if (!images.length && !files.length) { setError('Add at least one product photo.'); return }
    setBusy(true); setError('')
    try {
      const uploaded = await Promise.all(files.map((file) => publicImage(file, user.uid)))
      const common = { seller_name: sellerName.trim(), title: title.trim(), category, description: description.trim(), price_kes: Number(price), quantity: Number(quantity), condition, seller_whatsapp: sellerWhatsapp.trim(), seller_phone: sellerPhone.trim() || null, seller_location: location.trim(), images: [...images, ...uploaded].slice(0, 5) }
      if (existing) {
        const { error: updateError } = await supabase.from('soko_products').update(common).eq('id', existing.id).eq('seller_user_id', user.uid)
        if (updateError) throw updateError
      } else {
        const { error: insertError } = await supabase.from('soko_products').insert({ ...common, seller_user_id: user.uid, status: 'awaiting_payment' })
        if (insertError) throw insertError
      }
      await onSaved(); onCancel()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the listing.') }
    finally { setBusy(false) }
  }
  function pick(filesList: FileList | null) {
    const chosen = Array.from(filesList || []).slice(0, Math.max(0, 5 - images.length - files.length))
    if (chosen.some((f) => !f.type.startsWith('image/'))) { setError('Choose image files only.'); return }
    setFiles((current) => [...current, ...chosen])
  }
  return <form className="soko-admin-card soko-product-form" onSubmit={(event) => void submit(event)}>
    <h2><Package size={19}/> {existing ? 'Edit product listing' : 'List a product'}</h2>
    <p className="soko-hint">Each product listing costs 10% of its price and stays active for one month after payment is confirmed.</p>
    {error && <p className="soko-alert error">{error}</p>}
    <label>Product name<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Engineering textbook" /></label>
    <div className="soko-form-row"><label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></label><label>Condition<select value={condition} onChange={(e) => setCondition(e.target.value)}>{['New','Like new','Good','Fair','For parts'].map((x) => <option key={x}>{x}</option>)}</select></label></div>
    <label>Description<textarea maxLength={1500} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Add useful details, size, model, or what is included." /></label>
    <div className="soko-form-row"><label>Price (KSh)<input required min="1" type="number" step="1" value={price} onChange={(e) => setPrice(e.target.value)} disabled={lockedPrice} /></label><label>Quantity available<input required min="0" type="number" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label></div>
    <label>Product photos · up to 5<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => pick(e.target.files)} /></label>
    {(images.length > 0 || files.length > 0) && <div className="soko-photo-strip">{images.map((image, i) => <button type="button" key={image} onClick={() => setImages((current) => current.filter((_, index) => index !== i))}><img src={image} alt="Current product"/><span>Remove</span></button>)}{files.map((file, i) => <button type="button" key={`${file.name}-${i}`} onClick={() => setFiles((current) => current.filter((_, index) => index !== i))}><span>{file.name}</span><small>Remove</small></button>)}</div>}
    <h3 className="soko-contact-heading">Seller contact shown on this product</h3>
    <label>Your name<input required minLength={2} maxLength={60} value={sellerName} onChange={(e) => setSellerName(e.target.value)} /></label>
    <div className="soko-form-row"><label>WhatsApp number<input required type="tel" inputMode="tel" value={sellerWhatsapp} onChange={(e) => setSellerWhatsapp(e.target.value)} placeholder="0712 345 678" /></label><label>Call number · optional<input type="tel" inputMode="tel" value={sellerPhone} onChange={(e) => setSellerPhone(e.target.value)} placeholder="0712 345 678" /></label></div>
    <label>Pickup area<input required value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Chuka town, Gate B" /></label>
    <div className="soko-commission-preview">Listing fee · 10% for one month <strong>{money(fee)}</strong></div>
    <div className="soko-form-actions"><button className="soko-primary" disabled={busy}>{busy ? 'Saving…' : existing ? 'Save changes' : 'Submit listing'}</button><button type="button" className="soko-quiet" onClick={onCancel}>Cancel</button></div>
  </form>
}

export default function ChukaSoko({ user, onSignIn, onBack }: Props) {
  const [products, setProducts] = useState<Product[]>([])
  const [myProducts, setMyProducts] = useState<Product[]>([])
  const [pending, setPending] = useState<Product[]>([])
  const [view, setView] = useState<'market'|'seller'|'admin'>('market')
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [selected, setSelected] = useState<Product | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const isAdmin = ['sidenywafula30@gmail.com','bluetmobcompany@gmail.com'].includes((user?.email || '').toLowerCase())

  const load = useCallback(async () => {
    if (!supabase) { setError('Supabase is not connected. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'); return }
    setBusy(true); setError('')
    try {
      const publicQuery = supabase.from('soko_products').select('*').eq('status','active').gt('listing_expires_at',new Date().toISOString()).order('created_at',{ascending:false})
      const ownQuery = user ? supabase.from('soko_products').select('*').eq('seller_user_id',user.uid).order('created_at',{ascending:false}) : Promise.resolve({data:[],error:null})
      const adminQuery = user && isAdmin ? supabase.from('soko_products').select('*').eq('status','payment_submitted').order('created_at',{ascending:true}) : Promise.resolve({data:[],error:null})
      const [pub, own, adm] = await Promise.all([publicQuery,ownQuery,adminQuery])
      if (pub.error) throw pub.error
      if (own.error) throw own.error
      if (adm.error) throw adm.error
      setProducts((pub.data || []) as Product[]); setMyProducts((own.data || []) as Product[]); setPending((adm.data || []) as Product[])
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load Chuka Soko.') }
    finally { setBusy(false) }
  },[user,isAdmin])
  useEffect(() => { void load() },[load])
  const visible = useMemo(() => products.filter((p) => (category === 'All' || p.category === category) && (!query.trim() || `${p.title} ${p.category} ${p.description} ${p.seller_name} ${p.seller_location}`.toLowerCase().includes(query.trim().toLowerCase()))),[products,category,query])

  async function submitPaymentReference(product: Product, reference: string) {
    if (!supabase) return
    const { error: updateError } = await supabase.from('soko_products').update({ payment_reference: reference.trim(), status:'payment_submitted' }).eq('id',product.id).eq('seller_user_id',user?.uid || '')
    if (updateError) throw updateError
    setNotice('Payment reference submitted. Your listing goes live after Soko admin confirms it.')
    await load()
  }
  async function renew(product: Product) {
    if (!supabase) return
    const { error: renewError } = await supabase.from('soko_products').update({ status:'awaiting_payment', payment_reference:null }).eq('id',product.id).eq('seller_user_id',user?.uid || '')
    if (renewError) setError(renewError.message); else { setNotice('Listing renewal started. Pay the displayed fee and submit the M-Pesa code.'); await load() }
  }
  async function remove(product: Product) {
    if (!supabase || !window.confirm(`Delete “${product.title}”?`)) return
    const { error: deleteError } = await supabase.from('soko_products').delete().eq('id',product.id).eq('seller_user_id',user?.uid || '')
    if (deleteError) setError(deleteError.message); else { setNotice('Listing deleted.'); await load() }
  }
  async function report(product: Product) {
    const reason = window.prompt('Why are you reporting this product?')?.trim()
    if (!reason || !supabase) return
    const { error: reportError } = await supabase.from('soko_product_reports').insert({ product_id:product.id, reporter_user_id:user?.uid || null, reason })
    if (reportError) setError(reportError.message); else setNotice('Report sent to the Soko admin.')
  }
  async function review(product: Product, status: 'active'|'rejected') {
    if (!supabase) return
    const { error: reviewError } = await supabase.from('soko_products').update({ status, admin_note: status === 'rejected' ? (window.prompt('Reason for rejection?') || 'Listing not approved.') : null }).eq('id',product.id)
    if (reviewError) setError(reviewError.message); else { setNotice(status === 'active' ? 'Payment confirmed and listing is live for one month.' : 'Listing rejected.'); await load() }
  }

  return <section className="soko-shell">
    <div className="soko-topbar"><button className="soko-back" onClick={view === 'market' ? onBack : () => setView('market')}><ArrowLeft size={17}/> {view === 'market' ? 'Back to communities' : 'Chuka Soko'}</button><div className="soko-brand"><span className="soko-brand-logo"><img src={`${BASE}soko.jpeg`} alt="Chuka Soko"/></span><div><strong>Chuka Soko</strong><small>Campus marketplace</small></div></div><nav className="soko-nav"><button className={view==='market'?'active':''} onClick={() => setView('market')}><ShoppingBag size={15}/> Shop</button>{user && <button className={view==='seller'?'active':''} onClick={() => setView('seller')}><Package size={15}/> My listings</button>}{isAdmin && <button className={view==='admin'?'active':''} onClick={() => setView('admin')}><ShieldCheck size={15}/> Review fees</button>}</nav></div>
    {error && <p className="soko-alert error">{error}</p>}{notice && <p className="soko-alert success"><CheckCircle2 size={16}/>{notice}</p>}
    {!supabaseReady && <p className="soko-alert error">Supabase isn’t configured in this build.</p>}
    {view === 'market' && <>
      <div className="soko-hero"><div className="soko-hero-copy"><span className="soko-kicker">CHUKA’S CAMPUS MARKETPLACE</span><h1>Good finds,<br/><em>right around campus.</em></h1><p>Discover products from Chuka students. Contact sellers directly on WhatsApp or by phone.</p><div className="soko-support-links"><button onClick={() => user ? setView('seller') : onSignIn()}><Plus size={15}/> List a product</button></div></div><div className="soko-hero-art"><img src={`${BASE}soko.jpeg`} alt="Chuka Soko"/><span>Shop local. Trade together.</span></div></div>
      <div className="soko-market-tools"><label className="soko-search"><Search size={18}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products, sellers or location"/></label><div className="soko-categories">{['All',...CATEGORIES].map((item) => <button key={item} className={category===item?'selected':''} onClick={() => setCategory(item)}>{item}</button>)}</div></div>
      <div className="soko-market-listing-heading"><div><span className="soko-kicker">MADE FOR COMRADES</span><h2>Explore campus finds</h2></div><small>{visible.length} {visible.length===1?'listing':'listings'}</small></div>
      {busy && !products.length ? <div className="soko-loading"><LoaderCircle className="spin"/> Loading products…</div> : visible.length ? <div className="soko-product-grid">{visible.map((p) => <ProductCard key={p.id} product={p} onOpen={setSelected} onReport={(item) => void report(item)}/>)}</div> : <div className="soko-empty"><ShoppingBag size={32}/><h3>No products yet</h3><p>When students list products, they’ll appear here.</p></div>}
      <p className="soko-notice"><ShieldCheck size={17}/> Buyers pay sellers directly. Check the item and meet in a safe public place.</p>
    </>}
    {view === 'seller' && (!user ? <div className="soko-status-card"><h2>Sign in to sell</h2><p>Use your Chuka Comrades account to list and manage multiple products.</p><button className="soko-primary" onClick={onSignIn}>Sign in</button></div> : <div className="soko-seller-page"><div className="soko-seller-head"><span className="soko-kicker">SELL ON CHUKA SOKO</span><h1>My product listings</h1><p>Each product is listed for one month after its 10% fee is confirmed.</p></div>{editing ? <ListingForm user={user} existing={editing==='new'?undefined:editing} onSaved={load} onCancel={() => setEditing(null)}/> : <button className="soko-primary add-btn" onClick={() => setEditing('new')}><Plus size={16}/> List another product</button>}
      {!myProducts.length ? <div className="soko-empty"><Package size={30}/><h3>No listings yet</h3><p>You can list several products from this account.</p></div> : <div className="soko-admin-card"><h2><Package size={18}/> Your products</h2>{myProducts.map((p) => <article className="soko-row" key={p.id}><div className="soko-row-main">{p.images[0] && <img src={p.images[0]} alt=""/>}<span><strong>{p.title}</strong><small>{money(p.price_kes)} · {p.status.replaceAll('_',' ')}{p.listing_expires_at ? ` · active until ${new Date(p.listing_expires_at).toLocaleDateString('en-KE')}` : ''}</small></span></div>
        {['awaiting_payment','payment_submitted'].includes(p.status) && <div className="soko-pay-due"><span>10% listing fee <strong>{money(p.fee_kes)}</strong></span>{p.status==='awaiting_payment' && <><a href={whatsapp(ADMIN_WA,`Hello Chuka Soko admin, I am listing “${p.title}”. Please share or confirm the M-Pesa payment details for the ${money(p.fee_kes)} listing fee.`)} target="_blank" rel="noreferrer">Get payment details on WhatsApp</a><PaymentReference product={p} onSubmit={submitPaymentReference}/></>}{p.status==='payment_submitted' && <small><Clock3 size={13}/> Payment submitted for admin review</small>}</div>}
        {p.status==='rejected' && <p className="soko-alert error">{p.admin_note || 'This listing was not approved.'}</p>}
        {p.status==='active' && p.listing_expires_at && new Date(p.listing_expires_at) <= new Date() && <button className="soko-secondary" onClick={() => void renew(p)}>Renew for one month · {money(p.fee_kes)}</button>}
        {p.status==='active' && p.listing_expires_at && new Date(p.listing_expires_at) > new Date() && <span className="soko-badge ok">Live</span>}
        <div className="soko-row-actions"><button onClick={() => setEditing(p)} title="Edit listing">Edit</button>{p.status!=='active' && <button className="danger" onClick={() => void remove(p)} title="Delete listing"><Trash2 size={14}/></button>}</div>
      </article>)}</div>}</div>)}
    {view === 'admin' && isAdmin && <div className="soko-admin-card"><h2><ShieldCheck size={19}/> Review listing payments</h2><p>Confirm the M-Pesa reference before making a listing active for one month.</p>{pending.length===0?<div className="soko-inline-empty">No product fees are waiting for review.</div>:pending.map((p)=><article className="soko-row" key={p.id}><div className="soko-row-main">{p.images[0]&&<img src={p.images[0]} alt=""/>}<span><strong>{p.title}</strong><small>{p.seller_name} · {money(p.price_kes)} · {p.seller_location} · {p.payment_reference}</small><small>WhatsApp {p.seller_whatsapp}{p.seller_phone?` · Call ${p.seller_phone}`:''}</small></span></div><b className="soko-due">{money(p.fee_kes)}</b><div className="soko-row-actions wide"><button className="primary" onClick={() => void review(p,'active')}>Confirm &amp; publish</button><button className="danger" onClick={() => void review(p,'rejected')}>Reject</button></div></article>)}</div>}
    {selected && <div className="soko-modal-backdrop" onClick={() => setSelected(null)}><div className="soko-modal soko-product-detail" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><button className="soko-modal-close" onClick={() => setSelected(null)} aria-label="Close"><X size={18}/></button><div className="soko-gallery"><img src={selected.images[0]} alt={selected.title}/>{selected.images.length>1 && <div className="soko-gallery-thumbs">{selected.images.map((image,index)=><img key={`${image}-${index}`} src={image} alt={`${selected.title} ${index+1}`}/>)}</div>}</div><div className="soko-modal-info"><span className="soko-product-category">{selected.category}</span><h2>{selected.title}</h2><strong className="soko-price big">{money(selected.price_kes)}</strong><div className="soko-product-meta"><span>{selected.condition}</span><span>{selected.quantity} available</span><span>{selected.seller_location}</span></div><p className="soko-modal-desc">{selected.description}</p><div className="soko-seller-contact"><b>{selected.seller_name}</b><a className="soko-buy" href={whatsapp(selected.seller_whatsapp,`Hi ${selected.seller_name}, I’m interested in “${selected.title}” listed on Chuka Soko for ${money(selected.price_kes)}. Is it still available?`)} target="_blank" rel="noreferrer"><MessageCircle size={16}/> Chat seller on WhatsApp</a>{selected.seller_phone&&<a className="soko-call" href={`tel:+${phoneDigits(selected.seller_phone)}`}><Phone size={15}/> Call seller <span>+{phoneDigits(selected.seller_phone)}</span></a>}</div><small className="soko-modal-safe">Arrange payment and pickup directly with the seller. Meet in a safe public place and inspect the product.</small></div></div></div>}
    <footer className="soko-footer"><span>Chuka Soko</span><span>·</span><span>Supabase marketplace for Chuka Comrades</span></footer>
  </section>
}

function PaymentReference({product,onSubmit}:{product:Product;onSubmit:(product:Product,reference:string)=>Promise<void>}){
  const [reference,setReference]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('')
  async function submit(e:FormEvent){e.preventDefault();setBusy(true);setError('');try{await onSubmit(product,reference)}catch(err){setError(err instanceof Error?err.message:'Could not submit payment.')}finally{setBusy(false)}}
  return <form className="soko-reference-form" onSubmit={(e)=>void submit(e)}><label>M-Pesa code<input required minLength={5} value={reference} onChange={(e)=>setReference(e.target.value.toUpperCase())} placeholder="e.g. QAB12CDE34"/></label><button disabled={busy}>{busy?'Sending…':'Submit payment code'}</button>{error&&<small className="soko-access-error">{error}</small>}</form>
}
