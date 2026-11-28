import { Bookmark, LogOut, Menu, Moon, PenSquare, Shield, Sun, User } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SearchBox } from '@/components/common/SearchBox'
import { useAuth } from '@/hooks/useAuth'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/courses', label: 'Browse Courses' },
  { to: '/compare', label: 'Compare' },
  { to: '/write-review', label: 'Write a Review' },
  { to: '/bookmarks', label: 'Bookmarks' },
]

function ThemeToggle() {
  const { resolved, setTheme } = useTheme()
  return (
    <Button variant="ghost" size="icon" aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`} onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>
      {resolved === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  )
}

export function UserAvatar({ username, url, className }: { username?: string | null; url?: string | null; className?: string }) {
  return (
    <Avatar className={cn('size-8', className)}>
      {url && <AvatarImage src={url} alt="" />}
      <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">{(username ?? '?').slice(0, 2).toUpperCase()}</AvatarFallback>
    </Avatar>
  )
}

export function Navbar() {
  const { user, profile, signOut, isStaff } = useAuth()
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const onHome = location.pathname === '/'

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn('whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors hover:text-foreground', isActive ? 'text-foreground' : 'text-muted-foreground')

  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Logo />
        <nav className="hidden items-center lg:flex" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto hidden w-full max-w-xs xl:block">{!onHome && <SearchBox />}</div>
        <div className={cn('flex items-center gap-1', onHome ? 'ml-auto xl:ml-0' : 'ml-auto xl:ml-0')}>
          <ThemeToggle />
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="rounded-full focus-visible:ring-4 focus-visible:ring-primary/20 focus-visible:outline-none" aria-label="Account menu">
                  <UserAvatar username={profile?.username} url={profile?.avatar_url} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="truncate">@{profile?.username ?? '…'}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/profile">
                    <User className="size-4" /> Profile
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/bookmarks">
                    <Bookmark className="size-4" /> Bookmarks
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to="/write-review">
                    <PenSquare className="size-4" /> Write a review
                  </Link>
                </DropdownMenuItem>
                {isStaff && (
                  <DropdownMenuItem asChild>
                    <Link to="/admin">
                      <Shield className="size-4" /> Admin
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => signOut()}>
                  <LogOut className="size-4" /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="hidden items-center gap-1 sm:flex">
              <Button variant="ghost" asChild>
                <Link to="/login">Log in</Link>
              </Button>
              <Button asChild>
                <Link to="/signup">Sign up</Link>
              </Button>
            </div>
          )}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-80">
              <SheetHeader>
                <SheetTitle>Menu</SheetTitle>
              </SheetHeader>
              <div className="px-4">
                <SearchBox />
              </div>
              <nav className="flex flex-col px-2" aria-label="Mobile" onClick={() => setOpen(false)}>
                {NAV.map((n) => (
                  <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
                    {n.label}
                  </NavLink>
                ))}
                {user ? (
                  <>
                    <NavLink to="/profile" className={linkClass}>
                      Profile
                    </NavLink>
                    {isStaff && (
                      <NavLink to="/admin" className={linkClass}>
                        Admin
                      </NavLink>
                    )}
                    <button className="rounded-md px-3 py-2 text-left text-sm font-medium text-muted-foreground" onClick={() => signOut()}>
                      Log out
                    </button>
                  </>
                ) : (
                  <>
                    <NavLink to="/login" className={linkClass}>
                      Log in
                    </NavLink>
                    <NavLink to="/signup" className={linkClass}>
                      Sign up
                    </NavLink>
                  </>
                )}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
