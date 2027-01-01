type TagsFactory = {
	add(name: string, tags: unknown): void;
	setDefault(name: string): void;
};

type TeXClass = { tags(...args: unknown[]): void };

/**
 * MathJax registers equation tag classes for every TeX instance and never removes them. They keep
 * the instance in memory, and Marp creates a new one for every render. `TeX.tags` is the last step
 * of creating an instance; nothing looks the classes up after it.
 */
export function releaseMathTags(tex: unknown, tagsFactory: unknown) {
	const texClass = tex as TeXClass;
	const factory = tagsFactory as TagsFactory;
	const add = factory.add.bind(factory);
	const setTags = texClass.tags.bind(texClass);
	const generated = new Set<string>();

	factory.add = (name, tags) => {
		add(name, tags);
		if (/-\d+$/.test(name)) {
			generated.add(name);
		}
	};
	texClass.tags = (...args) => {
		setTags(...args);
		for (const name of generated) {
			add(name, undefined);
		}
		generated.clear();
		// \text{} creates its tags from the default, which would link to the previous instance.
		factory.setDefault("none");
	};
}
