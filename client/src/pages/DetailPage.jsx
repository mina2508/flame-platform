import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api, fileUrl } from '../api/client.js';
import { useAuth } from '../lib/auth.jsx';
import { can } from '../lib/permissions.js';

// One detail screen for all searchable/clickable entities:
//   /person/:id  /school/:id  /news/:id
//   /activity/content/:id   /activity/log/:id
// The backend enforces scope/role; this just renders what it returns.
export default function DetailPage({ type }) {
  const params = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const roles = user?.roles || [];
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState(null);

  // Map the route to the backend endpoint.
  const endpoint = (() => {
    if (type === 'person') return `/details/person/${params.id}`;
    if (type === 'student') return `/details/student/${params.id}`;
    if (type === 'school') return `/details/school/${params.id}`;
    if (type === 'news') return `/details/news/${params.id}`;
    if (type === 'activity') return `/details/activity/${params.kind}/${params.id}`;
    return null;
  })();

  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData(null);
    api.get(endpoint)
      .then((r) => { if (active) setData(r.data); })
      .catch((e) => { if (active) setError(e.response?.status === 403 ? "You don't have access to this item." : 'Could not load this item.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint]);

  if (loading) return <Center><Spinner /></Center>;
  if (error) return <Center><div className="glass-card p-6 text-center" style={{ borderRadius: 20, color: 'var(--danger)' }}>{error}</div></Center>;
  if (!data) return null;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <button onClick={() => navigate(-1)} className="text-sm" style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer' }}>← Back</button>

      {type === 'person' && <PersonView d={data} />}
      {type === 'student' && <StudentView d={data} />}
      {type === 'school' && <SchoolView d={data} />}
      {/* Role-aware actions: people/students managed in the Database tab by
          those allowed (admin; resident/priest for own-school teachers/students). */}
      {(type === 'person' || type === 'student') && (can(roles, 'manageTeachers') || can(roles, 'manageStudents')) && (
        <div className="flex gap-2">
          <Link to="/admin?tab=database" className="pill-btn text-sm">✎ Manage in Database</Link>
        </div>
      )}
      {type === 'school' && roles.includes('admin') && (
        <div className="flex gap-2">
          <Link to="/admin?tab=database" className="pill-btn text-sm">✎ Manage in Database</Link>
        </div>
      )}
      {type === 'news' && <NewsView d={data} onImg={setLightbox} />}
      {type === 'activity' && <ActivityView d={data} onImg={setLightbox} />}

      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000, display: 'grid', placeItems: 'center', cursor: 'zoom-out' }}>
          <img src={lightbox} alt="" style={{ maxWidth: '92vw', maxHeight: '92vh', borderRadius: 12 }} />
        </div>
      )}
    </div>
  );
}

function PersonView({ d }) {
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">{d.isPriest ? 'Priest' : (d.position || 'Person')}</p>
      <h1 className="font-serif text-ink text-2xl mb-3">{d.fullName}</h1>
      <Rows rows={[
        ['School', d.school?.name],
        ['Country', d.country || d.priestCountry],
        ['Position', d.position],
        ['Classes taught', d.classesTaught?.map((c) => c.name).join(', ')],
        ['Birthday', d.birthdate ? String(d.birthdate).slice(0, 10) : null],
        ['Contact', d.contact],
        ['Email', d.email],
      ]} />
      {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Contact details are hidden for your role.</p>}
    </div>
  );
}

function StudentView({ d }) {
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">Student</p>
      <h1 className="font-serif text-ink text-2xl mb-3">{d.fullName}</h1>
      <Rows rows={[
        ['Class', d.class],
        ['School', d.school?.name],
        ['Birthday', d.birthday],
        ['Father', d.fatherName],
        ['Father contact', d.fatherContact],
        ['Mother', d.motherName],
        ['Mother contact', d.motherContact],
      ]} />
      {d.contactHidden && <p className="text-xs mt-3" style={{ color: 'var(--muted)' }}>Parent contact details are hidden for your role.</p>}
    </div>
  );
}

function SchoolView({ d }) {
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">School</p>
      <h1 className="font-serif text-ink text-2xl mb-3">{d.name}</h1>
      <Rows rows={[
        ['Country', d.country],
        ['City / Region', [d.city, d.region].filter(Boolean).join(', ')],
        ['Address', d.address],
        ['Phone', d.phone],
        ['Email', d.email],
        ['Classes', d.classes?.map((c) => c.name).join(', ')],
        ['People', d.peopleCount != null ? d.peopleCount : null],
        ['Status', d.active ? 'Active' : 'Inactive'],
      ]} />
    </div>
  );
}

function NewsView({ d, onImg }) {
  return (
    <div className="glass-card overflow-hidden fade-up" style={{ borderRadius: 20 }}>
      {d.images?.[0] && <img src={fileUrl(d.images[0])} alt="" onClick={() => onImg(fileUrl(d.images[0]))} className="w-full object-cover" style={{ maxHeight: 360, cursor: 'zoom-in' }} />}
      <div className="p-6">
        <p className="eyebrow">News{d.postDate ? ` · ${String(d.postDate).slice(0, 10)}` : ''}</p>
        <h1 className="font-serif text-ink text-2xl mb-3">{d.title}</h1>
        <p style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)', lineHeight: 1.6 }}>{d.body}</p>
      </div>
    </div>
  );
}

function ActivityView({ d, onImg }) {
  const imgs = (d.images || []).filter(Boolean);
  return (
    <div className="glass-card p-6 fade-up" style={{ borderRadius: 20 }}>
      <p className="eyebrow">Activity{d.kind === 'log' ? ' (logged)' : ''}{d.date ? ` · ${String(d.date).slice(0, 10)}` : ''}</p>
      <h1 className="font-serif text-ink text-2xl mb-2">{d.title}</h1>
      {(d.school?.name || d.country) && <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>{[d.school?.name, d.country].filter(Boolean).join(' · ')}{d.loggedBy ? ` · logged by ${d.loggedBy}` : ''}</p>}
      {d.description && <p className="mb-4" style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)', lineHeight: 1.6 }}>{d.description}</p>}
      {imgs.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {imgs.map((u, i) => (
            <img key={i} src={fileUrl(u)} alt="" onClick={() => onImg(fileUrl(u))} className="w-full object-cover rounded-xl" style={{ aspectRatio: '1 / 1', cursor: 'zoom-in' }} />
          ))}
        </div>
      ) : (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>No photos.</p>
      )}
    </div>
  );
}

function Rows({ rows }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}>
      <tbody>
        {shown.map(([k, v]) => (
          <tr key={k}>
            <td style={{ padding: '6px 16px 6px 0', color: 'var(--muted)', fontSize: '0.85rem', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td>
            <td style={{ padding: '6px 0', fontSize: '0.9rem', color: 'var(--ink)' }}>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Center = ({ children }) => <div className="max-w-3xl mx-auto py-10">{children}</div>;
const Spinner = () => <div className="flex justify-center"><div className="w-8 h-8 border-3 border-flame border-t-transparent rounded-full animate-spin" /></div>;
