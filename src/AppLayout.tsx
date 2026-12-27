import { Suspense, useEffect } from 'react'
import { BookOpen, BookOpenCheck, FolderUp, Settings2, ShieldCheck, Star } from 'lucide-react'
import { Link, Outlet, useLocation } from 'react-router-dom'

const pages = [
  { to: '/', title: '题库首页', tab: '题库', icon: BookOpen },
  { to: '/wrong', title: '错题本', tab: '错题本', icon: BookOpenCheck },
  { to: '/wrong?source=favorite', title: '收藏夹', tab: '', icon: Star },
  { to: '/import', title: '导入题库', tab: '导入', icon: FolderUp },
  { to: '/settings', title: 'AI 与系统设置', tab: '设置', icon: Settings2 },
]

export function AppLayout() {
  const { pathname, search } = useLocation()
  const practicing = pathname.startsWith('/practice/')
  const parent = practicing ? (pathname === '/practice/wrong' ? '/wrong' : '/') : pathname
  const favorite = parent === '/wrong' && new URLSearchParams(search).get('source') === 'favorite'
  const active = favorite ? '/wrong?source=favorite' : parent
  const title = practicing ? '刷题练习' : pages.find(page => page.to === active)?.title
  useEffect(() => {
    document.title = title + ' · 知练 AI'
    window.scrollTo(0, 0)
  }, [pathname, title])

  return <>
    <aside className={practicing ? 'sidebar is-practicing' : 'sidebar'}>
      <Link to="/" className="brand" aria-label="知练 AI">
        <img src={import.meta.env.BASE_URL + 'logo.svg'} alt="" width="39" height="39"/>
        <span>知练 <b>AI</b></span>
      </Link>
      <nav aria-label="主导航">
        {pages.map(({ to, title, tab, icon: Icon }) => {
          const selected = active === to
          return <div key={to} className={tab ? 'nav-item' : 'nav-item desktop-only'}>
            {to === '/' && <p className="nav-group">学习空间</p>}
            {to === '/import' && <p className="nav-group">工具与设置</p>}
            <Link to={to} aria-label={title} aria-current={selected ? 'page' : undefined}
              className={'nav-link' + (selected ? ' current' : '') + (favorite && to === '/wrong' ? ' mobile-current' : '')}>
              <Icon size={20} strokeWidth={selected ? 2.3 : 1.85}/>
              <span className="hidden xl:inline">{title}</span>
              <span className="hidden md:inline xl:hidden">{to === '/settings' ? tab : title}</span>
              <span className="md:hidden">{tab}</span>
            </Link>
          </div>
        })}
      </nav>
      <div className="local-note">
        <ShieldCheck size={21}/>
        <div><p>本地存储</p><span>数据保存在当前浏览器</span></div>
      </div>
    </aside>
    <header className="mobile-header">
      <img src={import.meta.env.BASE_URL + 'logo.svg'} alt="知练 AI" width="30" height="30" />
      <span className="font-bold">{title}</span>
      {pathname === '/' && <Link to="/import" aria-label="新增题库" className="ml-auto flex items-center gap-1.5 text-sm font-semibold text-brand"><FolderUp size={17}/>导入题库</Link>}
    </header>
    <main className="workspace">
      <div className="page">
        {pathname !== '/' && !practicing && <h1 className="page-title">{title}</h1>}
        <Suspense fallback={<p role="status">正在加载…</p>}>
          <Outlet />
        </Suspense>
      </div>
    </main>
  </>
}
