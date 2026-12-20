import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms of Service | Maestra Vibe",
  description: "Terms governing the use of Maestra Vibe.",
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <section>
        <h2 className="text-lg font-semibold text-white">1. About these terms</h2>
        <p>These Terms of Service govern your access to and use of the Maestra Vibe website and services. By creating an account or using the service, you agree to these terms. Do not use the service if you do not agree.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">2. Your account</h2>
        <p>You are responsible for providing accurate account information, keeping your sign-in credentials secure, and activity carried out through your account. You must not impersonate another person, access another person's account without permission, or provide information you are not authorized to share.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">3. Your content</h2>
        <p>You retain your rights to content you create or upload. You give Maestra Vibe permission to host, store, process, display, and transmit that content only as reasonably necessary to operate, secure, and provide the features you use. Content visibility may depend on your profile and service settings.</p>
        <p>You are responsible for ensuring that you have the rights and permissions needed for content you upload or share. Do not post unlawful, infringing, deceptive, abusive, or harmful material.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">4. Connected social platforms</h2>
        <p>When you connect a third-party social account, you authorize the relevant provider to share information with Maestra Vibe according to the permissions you approve. Your use of that third-party service remains subject to its own terms and policies.</p>
        <p>Third-party platforms may change, restrict, or withdraw their services or permissions. We cannot guarantee uninterrupted access to those platforms or successful operation of features that depend on them. You can also manage authorization through the relevant platform's own settings.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">5. Acceptable use</h2>
        <p>You must not misuse the service, interfere with its security, attempt unauthorized access, distribute malware, violate another person's rights, or use automated methods to abuse or disrupt the platform. We may restrict or suspend accounts involved in serious or repeated violations.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">6. Availability and changes</h2>
        <p>Features may change, be temporarily unavailable, or depend on third-party services. We may update these terms when the service or applicable requirements change. The revised date will be shown on this page. Continued use after an update means you accept the revised terms, to the extent permitted by law.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">7. Disclaimers</h2>
        <p>Maestra Vibe is provided on an as-available basis. To the extent permitted by applicable law, we do not guarantee that the service will always be uninterrupted, error-free, or compatible with every third-party platform. Nothing in these terms removes rights that cannot legally be excluded.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">8. Contact</h2>
        <p>Questions about these terms can be sent to <a className="text-violet-300 hover:text-white" href="mailto:mastravibe@gmail.com">mastravibe@gmail.com</a>.</p>
      </section>
    </LegalPage>
  );
}