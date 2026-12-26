import { Group, Row } from './parts'

export function NotificationsSection() {
  return (
    <Group title="Tell me about" hint="Notifications aren't available yet. You can see progress in Library.">
      <Row id="notifyReady" />
      <Row id="notifyFailed" />
    </Group>
  )
}
