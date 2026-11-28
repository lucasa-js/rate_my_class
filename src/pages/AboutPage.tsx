import { Container } from '@/components/layout/Layout'

function H({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-10 scroll-mt-24 text-xl font-semibold tracking-tight">
      {children}
    </h2>
  )
}

export default function AboutPage() {
  return (
    <Container className="max-w-3xl">
      <h1 className="text-3xl font-semibold tracking-tight">About RateMyCourse</h1>
      <p className="mt-3 text-muted-foreground">
        RateMyCourse helps UCI students pick courses, plan schedules and choose professors using other students’ experiences. It is an independent,
        student-built project and is <strong className="text-foreground">not affiliated with, sponsored by, or endorsed by the University of California, Irvine</strong>.
      </p>

      <H id="ratings">How ratings work</H>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>Every number is calculated live from individual reviews. Nothing is entered by hand.</li>
        <li>Course ratings weight every review equally across all professors. They are not averages of professor averages.</li>
        <li>Professor ratings on a course page use only reviews of that professor teaching that course. Reviews with an unknown professor count toward the course only.</li>
        <li>Unanswered questions are ignored, not counted as zero. Yes/No percentages use only Yes and No answers.</li>
        <li>Sample sizes are always shown. Fewer than 5 reviews is marked as a small sample.</li>
        <li>Difficulty and workload measure intensity, not quality. A demanding course can be an excellent one.</li>
        <li>Helpful votes rank reviews; they never change ratings.</li>
        <li>Self-reported grades appear only in aggregate after at least 5 reports and are not official UCI grade distributions.</li>
      </ul>

      <H id="guidelines">Review guidelines</H>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>Review your own experience of the course: workload, exams, projects, organisation and teaching.</li>
        <li>Criticism of how a course was taught is welcome. Personal attacks, insults, or comments about anyone’s appearance or private life are not.</li>
        <li>No names of other students, no contact details, no private information.</li>
        <li>One review per course, professor and term. If you retake a course, review the new term separately.</li>
        <li>Report reviews that break these rules. Moderators can hide or remove them.</li>
      </ul>

      <H id="data">Data sources</H>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>
          Course titles, descriptions, units, prerequisites, restrictions and cross-listings come from the official{' '}
          <a className="text-primary hover:underline" href="https://catalogue.uci.edu/allcourses/" target="_blank" rel="noreferrer">
            UCI General Catalogue
          </a>{' '}
          (2026–27). Each course links to its catalogue entry.
        </li>
        <li>
          Teaching history (which professor taught a course in which term) comes from UCI Schedule of Classes records, via the community-run{' '}
          <a className="text-primary hover:underline" href="https://docs.icssc.club/" target="_blank" rel="noreferrer">
            Anteater API
          </a>
          . It may be incomplete; students can request missing professors.
        </li>
        <li>
          Some course pages also show opinions collected from student-written documents (a UCI CS class opinions document and the UCI ICS Discord class opinions
          document). They are labelled with their source, are not reviews by RateMyCourse users, have no ratings, and do not affect any score.
        </li>
      </ul>

      <H id="privacy">Privacy</H>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>Email addresses are never shown to other users.</li>
        <li>
          The “UCI email verified” badge means a user proved they own a UCI email address. It does not verify enrollment or that they took the course.
        </li>
        <li>Anonymous reviews hide your username and picture from everyone. The review stays linked to your account privately for editing and abuse prevention.</li>
        <li>Individual votes are private; only totals are shown.</li>
        <li>You can delete your account at any time from Settings, which removes your reviews, votes and bookmarks.</li>
      </ul>
    </Container>
  )
}
