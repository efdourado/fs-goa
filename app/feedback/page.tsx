import { redirect } from "next/navigation";

/** Feedback is a dialog on the About page now; old links land there with it open. */
export default function FeedbackPage() {
  redirect("/sobre#feedback");
}
