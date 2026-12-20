import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy | Maestra Vibe",
  description: "How Maestra Vibe handles account, content, and connected social account information.",
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <section>
        <h2 className="text-lg font-semibold text-white">1. Introduction</h2>
        <p>This policy explains how Maestra Vibe handles information when you use our website and services. The information processed depends on the features you use and the permissions you grant.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">2. Information we process</h2>
        <ul className="list-disc space-y-2 pl-6">
          <li><strong className="text-white">Account and profile information:</strong> account identifiers, username, name, biography, profile image, and information needed to authenticate your account.</li>
          <li><strong className="text-white">Content and activity:</strong> posts, images, videos, messages, comments, status updates, reactions, follows, and other information you choose to create or share through the service.</li>
          <li><strong className="text-white">Connected social accounts:</strong> provider name, external account identifier, account name, username, profile image, granted permission scopes, connection status, and authorization tokens needed to maintain the connection.</li>
          <li><strong className="text-white">Technical and security information:</strong> information necessary to maintain sessions, protect accounts, diagnose errors, and secure the service.</li>
        </ul>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">3. How we use information</h2>
        <p>We use information to create and manage accounts, display profiles and content, provide messaging and community features, maintain social account connections, operate requested features, respond to support requests, prevent abuse, protect platform security, and meet legal obligations.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">4. Social account tokens and security</h2>
        <p>When you authorize a social platform connection, we process the account information and permissions returned by that provider. Social access tokens stored by our social integration system are encrypted using AES-256-GCM before being saved. The connected-account listing endpoint returns basic account details rather than the stored token values.</p>
        <p>We use authorization information only to operate the connection and features you request. You may also revoke Maestra Vibe's access through the relevant provider's settings. No online storage or transmission method can be guaranteed to be completely secure.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">5. Service providers and sharing</h2>
        <p>We may share the information needed to operate the service with infrastructure, authentication, database, storage, and security providers, and with a social platform when you choose to connect an account or use a feature that requires it. We may also disclose information when required by law or when necessary to protect users, the service, or our legal rights.</p>
        <p>We do not make your social access tokens publicly visible. Third-party services process information under their own privacy policies and terms.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">6. Cookies and sessions</h2>
        <p>Essential session technologies, including authentication cookies, may be used to keep you signed in, maintain secure sessions, and provide requested functionality. Blocking these technologies may prevent parts of the service from working correctly.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">7. Retention</h2>
        <p>We retain information for as long as needed to provide the service, maintain account security, resolve disputes, and meet legal obligations. When information is no longer needed, we take reasonable steps to delete it or remove identifying details. Copies in protected backups may remain until those backups are rotated or removed through normal processes.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">8. Your choices and deletion requests</h2>
        <p>You can choose whether to connect a third-party social account and which permissions to approve. You may revoke a connection through the relevant provider. To request deletion of your Maestra Vibe account or information associated with a connected social account, email us from your registered email address and include your username and the provider involved.</p>
        <p>We will verify the request before processing it. We will delete or de-identify eligible information, including stored social connection records and tokens, subject to information we must retain for legal, security, or legitimate operational reasons. Deleting a Maestra Vibe record does not itself delete information held by the third-party platform; you may need to request that separately from that platform.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">9. Children's privacy</h2>
        <p>Maestra Vibe is not directed to children under 13. We do not knowingly seek to collect personal information from children under 13. If you believe a child has provided personal information, contact us so the matter can be reviewed.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">10. Changes and contact</h2>
        <p>We may update this policy as our service or legal requirements change. The latest revision date appears at the top of this page.</p>
        <p>For privacy questions or account and data deletion requests, contact <a className="text-violet-300 hover:text-white" href="mailto:mastravibe@gmail.com">mastravibe@gmail.com</a>.</p>
      </section>
    </LegalPage>
  );
}