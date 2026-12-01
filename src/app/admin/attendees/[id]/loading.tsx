const AttendeeLoading = () => (
    <section className="card bg-white" aria-busy="true" aria-label="Loading the registration">
        <div className="mb-6 space-y-3">
            <div className="h-4 w-28 animate-pulse rounded bg-teal-dark/10" />
            <div className="h-8 w-64 animate-pulse rounded bg-teal-dark/10" />
            <div className="h-4 w-96 max-w-full animate-pulse rounded bg-teal-dark/10" />
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-5">
                <div className="h-40 animate-pulse rounded-2xl bg-teal-dark/5" />
                <div className="h-32 animate-pulse rounded-2xl bg-teal-dark/5" />
            </div>
            <div className="h-80 animate-pulse rounded-2xl bg-teal-dark/5" />
        </div>
    </section>
);

export default AttendeeLoading;
