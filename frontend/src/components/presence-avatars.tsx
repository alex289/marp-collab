import type { Awareness } from "y-protocols/awareness.js";
import {
	Avatar,
	AvatarFallback,
	AvatarGroup,
	AvatarGroupCount,
	AvatarImage,
} from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getInitials } from "@/lib/utils";
import { useAwarenessSnapshot } from "@/hooks/use-awareness-snapshot";
import { parsePresenceParticipant } from "@/features/project-files/project-file-presence";

type Participant = {
	id: string;
	name: string;
	color: string;
	image: string | null;
};

const MAX_VISIBLE_PARTICIPANTS = 5;
const noParticipants: Participant[] = [];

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
	const participants = useAwarenessSnapshot(awareness, selectParticipants, noParticipants);

	if (participants.length === 0) {
		return null;
	}

	const visibleParticipants = participants.slice(0, MAX_VISIBLE_PARTICIPANTS);
	const hiddenParticipants = Math.max(0, participants.length - visibleParticipants.length);
	const label = `${participants.length} online`;

	return (
		<AvatarGroup className="mr-1 sm:mr-2" aria-label={label}>
			{visibleParticipants.map((participant) => (
				<Tooltip key={participant.id}>
					<TooltipTrigger
						render={
							<Avatar
								size="sm"
								className={`ring-2 ring-card after:border-0 sm:size-7 ${onParticipantClick ? "cursor-pointer" : ""}`}
								render={
									onParticipantClick ? (
										<button
											type="button"
											aria-label={`Jump to ${participant.name}'s cursor`}
											onClick={() => onParticipantClick(participant.id)}
										/>
									) : undefined
								}
							>
								{participant.image ? (
									<AvatarImage src={participant.image} alt={participant.name} />
								) : null}
								<AvatarFallback
									className="text-white"
									style={{ backgroundColor: participant.color }}
								>
									{getInitials(participant.name)}
								</AvatarFallback>
							</Avatar>
						}
					/>
					<TooltipContent>{participant.name}</TooltipContent>
				</Tooltip>
			))}
			{hiddenParticipants > 0 ? <AvatarGroupCount>+{hiddenParticipants}</AvatarGroupCount> : null}
		</AvatarGroup>
	);
};
