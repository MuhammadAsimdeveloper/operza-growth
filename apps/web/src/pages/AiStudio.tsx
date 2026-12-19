import { AiStudio2Panel } from '../components/AiStudio2Panel';

export default function AiStudio() {
  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Automation &amp; AI</div>
          <h1>AI Agent Studio</h1>
        </div>
      </header>
      <section className="atlas-hero">
        <div className="atlas-eyebrow">BOUNDED AI WORKFORCE</div>
        <h2>Configure agents with explicit limits and permissions</h2>
        <p>Manage workspace agents, specialist starting points, model readiness, consent-backed memory, run records and deterministic safety evaluations.</p>
      </section>
      <AiStudio2Panel />
    </main>
  );
}
