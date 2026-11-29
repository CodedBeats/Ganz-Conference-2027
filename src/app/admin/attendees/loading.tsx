import { AttendeeListSkeleton } from "@/components/admin/attendees/AttendeeListSkeleton";

// First visit only; filter, sort and page changes show the page's own Suspense fallback
const AttendeesLoading = () => (
    <section className="card bg-white">
        <h2 className="mb-5 text-2xl leading-tight font-heading sm:text-3xl">Attendees</h2>
        <AttendeeListSkeleton />
    </section>
);

export default AttendeesLoading;
