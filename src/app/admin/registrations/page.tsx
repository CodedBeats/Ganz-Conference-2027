import { redirect } from "next/navigation";
import { ATTENDEES_PATH } from "@/lib/registration/attendees";

// The old "Coming soon" placeholder; the attendee list replaced it (P2-20)
const RegistrationsPage = () => {
    redirect(ATTENDEES_PATH);
};

export default RegistrationsPage;
