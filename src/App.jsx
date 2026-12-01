import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import SearchBar from './components/SearchBar.jsx';
import Home from './pages/Home.jsx';
import Detail from './pages/Detail.jsx';
import Library from './pages/Library.jsx';

export default function App() {
  const { pathname } = useLocation();
  const isHome = pathname === '/';

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            Shelf
          </Link>
          {!isHome && (
            <div className="topbar-search">
              <SearchBar compact />
            </div>
          )}
          <nav>
            <NavLink to="/library" className="nav-link">
              My Library
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/media/:type/:id" element={<Detail />} />
          <Route path="/library" element={<Library />} />
          <Route path="/library/:type" element={<Library />} />
          <Route path="*" element={<p className="notice">Page not found.</p>} />
        </Routes>
      </main>
    </>
  );
}
