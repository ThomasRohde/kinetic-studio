import { Download, ExternalLink } from 'lucide-react'
import { version } from '../../plugin/.claude-plugin/plugin.json'
import { Modal } from './controls'
import { useStudio } from './state'

const site = 'https://thomasrohde.github.io/kinetic-studio/'
const guide = 'https://github.com/ThomasRohde/kinetic-studio/blob/main/plugin/README.md'

export function ClaudePlugin() {
  const s = useStudio()
  return (
    <Modal title="Claude plugin" onClose={() => s.show()}>
      <p>
        With this plugin, Claude opens Studio in its own window on your computer. You see each change as
        Claude models. You need Chrome, Edge or Brave, and Node.js 20 or later.
      </p>
      <b>Claude Code</b>
      <p>Run these two commands in a terminal, then start a new session.</p>
      <pre className="commands">
        {`claude plugin marketplace add ${site}plugin/marketplace.json\nclaude plugin install kinetic-studio@kinetic-studio`}
      </pre>
      <b>Your Claude account</b>
      <p>
        Download the zip file. In Claude, select Customize → Plugins → Add → Upload plugin. The tools run in
        Claude Code and in Cowork on your computer, but not in chat.
      </p>
      <a href={import.meta.env.BASE_URL + 'plugin/kinetic-studio-plugin.zip'} download>
        Download plugin {version} <Download />
      </a>
      <div className="actions">
        <a href={guide} target="_blank" rel="noreferrer">
          Plugin guide <ExternalLink />
        </a>
        <button onClick={() => s.show()}>Close</button>
      </div>
    </Modal>
  )
}
