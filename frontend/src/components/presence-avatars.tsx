import type { Awareness } from "y-protocols/awareness.js";
import { AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UserAvatar } from "@/components/user-avatar";
import { useAwarenessSnapshot } from "@/hooks/use-awareness-snapshot";
import { parsePresenceParticipant } from "@/features/project-files/project-file-presence";

type Participant = {
	id: string;
	name: string;
	image: string | null;
};

const MAX_VISIBLE_PARTICIPANTS = 5;
const noParticipants: Participant[] = [];

function participantsEqual(prev: Participant[], next: Participant[]): boolean {
	if (prev.length !== next.length) {
		return false;
	}
	for (let i = 0; i < prev.length; i += 1) {
		const a = prev[i]!;
		const b = next[i]!;
		if (a.id !== b.id || a.name !== b.name || a.image !== b.image) {
			return false;
		}
	}
	return true;
}

function selectParticipants(states: Map<number, Record<string, unknown>>): Participant[] {
	const byId = new Map<string, Participant>();

	for (const state of states.values()) {
		// Presence comes from other clients; a non-string name would crash rendering for everyone.
		const participant = parsePresenceParticipant(state.user);
		if (participant) {
			byId.set(participant.id, participant);
		}
	}

	return Array.from(byId.values());
}

export const PresenceAvatars = ({
	awareness,
	onParticipantClick,
}: {
	awareness: Awareness | null;
	onParticipantClick?: (participantId: string) => void;
}) => {
	const participants = useAwarenessSnapshot(
		awareness,
		selectParticipants,
		noParticipants,
		participantsEqual,
	);

	if (participants.length === 0) {
		return null;
	}

	const visibleParticipants = participants.slice(0, MAX_VISIBLE_PARTICIPANTS);
	const hiddenParticipants = Math.max(0, participants.length - visibleParticipants.length);
	const label = `${participants.length} online`;

	return (
		<AvatarGroup className="mr-1 -space-x-0.5" aria-label={label}>
			{visibleParticipants.map((participant) => (
				<Tooltip key={participant.id}>
					<TooltipTrigger
						render={
							<UserAvatar
								name={participant.name}
								image={participant.image}
								imageAlt={participant.name}
								size="sm"
								className={`ring-1 ring-background ${onParticipantClick ? "cursor-pointer" : ""}`}
								render={
									onParticipantClick ? (
										<button
											type="button"
											aria-label={`Jump to ${participant.name}'s cursor`}
											onClick={() => onParticipantClick(participant.id)}
										/>
									) : undefined
								}
							/>
						}
					/>
					<TooltipContent>{participant.name}</TooltipContent>
				</Tooltip>
			))}
			{hiddenParticipants > 0 ? <AvatarGroupCount>+{hiddenParticipants}</AvatarGroupCount> : null}
		</AvatarGroup>
	);
};
