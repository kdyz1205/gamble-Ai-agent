import LegalPage from "@/components/legal/LegalPage";
import SupportReportForm from "@/components/support/SupportReportForm";

export default function SupportPage() {
  return (
    <>
      <LegalPage
        activePath="/support"
        eyebrow="Support"
        title="Support and Safety"
        updated="December 20, 2026"
        sections={[
          {
            title: "Report content",
            body: [
              "Choose Report content in the form below to flag abuse, unsafe challenges, harassment, illegal material, infringement, hate speech or sexually explicit content.",
              "Include the quest link, username, proof link if available, and a short explanation so the review can preserve state and result context.",
            ],
          },
          {
            title: "Block a user",
            body: [
              "Sign in, choose Block a user below and enter their exact username. You can also block the creator from Discover. This hides their open Quests and prevents new matches. Existing match records remain available for proof and review.",
            ],
          },
          {
            title: "Quest or result help",
            body: [
              "Choose Support request for help with your account, a result, a credit balance, a proof upload or App Review access. You can use this form without signing in.",
              "Include a contact email if you need a reply. Keep your report ID for follow-up. Never include passwords, sign-in codes or private keys.",
            ],
          },
        ]}
      >
        <SupportReportForm />
      </LegalPage>
    </>
  );
}
