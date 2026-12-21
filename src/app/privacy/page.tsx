import Link from "next/link";
import LegalPage from "@/components/legal/LegalPage";

export default function PrivacyPage() {
  return (
    <LegalPage
      activePath="/privacy"
      eyebrow="Privacy"
      title="Privacy Policy"
      updated="December 20, 2026"
      sections={[
        {
          title: "Accounts and Quests",
          body: [
            "Summon World uses your email address, username, account ID and session cookies to sign you in and protect your account. We store a password hash for email sign-in. If you use Google sign-in on the web, we also receive profile information such as your name and picture.",
            "We record your Quest rules, invitations, participants, submitted proof, Quiz answers, scores, results and credit history. We link these records and actions such as joining a Quest to your account so you can resume play, check your results and resolve disputes.",
            "Your username, picture and public Quest details can appear in discovery and activity feeds. People you invite may share their links. Other players in a Quest can see its proof and results. Anyone can view proof in a public Quest.",
          ],
        },
        {
          title: "Photos, voice and location",
          body: [
            "If you submit a photo or video, we store the file or link and its description. Anyone with a direct public file link may be able to view the media even if the Quest is unlisted. We may extract frames to check the proof. Video can include sound. Only share recordings you have permission to use.",
            "Voice input is optional. You can type instead. Your device or browser may use its speech service to transcribe a recording. When server transcription is enabled, we send the recording to OpenAI to turn speech into text.",
            "Where nearby discovery is available, location permission allows us to use your coordinates to sort Quests by distance. Coordinates can be precise. If you save your location, we store the coordinates and the time of the update.",
            "You can turn off camera, microphone, photo or location access in device or browser settings. This stops future access through that permission. It does not remove material you already submitted.",
          ],
        },
        {
          title: "Service providers and AI",
          body: [
            "Hosting, database and file storage providers process account and Quest information to run the service. We do not sell personal data or use it for cross-app tracking.",
            "For AI-assisted drafting or AI-refereed results, the selected provider can receive your challenge text, rules, descriptions, photos or video frames. Depending on the feature and configuration, providers include OpenAI, Google, Anthropic, Microsoft Azure, Groq, Mistral AI, DeepSeek, xAI, Together AI and Fireworks AI. Keep passwords, private links and unrelated personal information out of your prompts and proof.",
            "In the iPhone app, you can decline the sharing prompt before sending a draft, submitting proof, starting voice input or requesting AI review. Canceling stops that action. Proof you already submitted can still be reviewed when another player requests a result.",
            "Authorized reviewers can inspect evidence when a result is disputed. When you contact support, we record the request, any username or link you report, the contact details you provide and browser information to investigate and respond.",
            "When you block a player, we record both account IDs to hide their open Quests from your signed-in discovery list and prevent new matches. Blocking does not remove records of existing matches.",
          ],
        },
        {
          title: "Retention and account deletion",
          body: [
            "We keep account and Quest records while you use the service. To request deletion of your account and associated personal data, sign in and open Profile, then Settings. You can check the request status there and withdraw a pending request.",
            "Deletion takes time because a person reviews the request. Open disputes and unsettled credits may need to be resolved first. Limited transaction and audit records may need to be retained to resolve those matters or meet legal obligations.",
            "For privacy questions, requests to withdraw consent or help with an existing submission, open the support form below and choose Support request. Include your report ID if you already have one.",
          ],
        },
      ]}
    >
      <p className="mt-6 flex flex-wrap gap-5 text-sm font-semibold underline underline-offset-4">
        <Link href="/app/settings">Manage account or request deletion</Link>
        <Link href="/support">Open support form</Link>
      </p>
    </LegalPage>
  );
}
