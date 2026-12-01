import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SearchBar from '../components/SearchBar.jsx';
import Poster from '../components/Poster.jsx';
import { getLibrary } from '../api.js';
import { typeLabel } from '../labels.js';

export default function Home() {
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    getLibrary()
      .then((items) => setRecent(items.slice(0, 12)))
      .catch(() => {});
  }, []);

  return (
    <div className="home">
      <section className="hero">
        <h1>What are you watching, reading or playing?</h1>
        <SearchBar autoFocus />
        <p className="hero-hint">Search a title, open it, and add it to your shelf.</p>
      </section>

      {recent.length > 0 && (
        <section className="recent">
          <div className="section-head">
            <h2>Recently added</h2>
            <Link to="/library">View library →</Link>
          </div>
          <div className="recent-strip">
            {recent.map((item) => (
              <Link key={`${item.type}-${item.id}`} to={`/media/${item.type}/${item.id}`} className="recent-card">
                <Poster src={item.poster} fallback={item.posterFallback} title={item.title} />
                <span className="recent-title">{item.title}</span>
                <span className="recent-meta">{typeLabel(item.type)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
