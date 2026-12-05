Fix useAnimatedStyle and useAnimatedProps throwing on plain modifier objects that have a value property, such as { $type: 'opacity', value: 0.5 } inside an array.
